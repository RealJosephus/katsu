mod texture;

use std::{cell::RefCell, io::Read, ptr};

const WINDOW: usize = 64 * 1024 * 1024;
const MAX_DICTIONARY: u32 = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Error(&'static str, usize);

fn resize(bytes: &mut Vec<u8>, size: usize) -> Result<(), Error> {
    bytes
        .try_reserve_exact(size.saturating_sub(bytes.len()))
        .map_err(|_| Error("Cannot reserve block memory", 0))?;
    bytes.resize(size, 0);
    Ok(())
}

fn lzma(input: &[u8], output: &mut Vec<u8>, size: usize) -> Result<(), Error> {
    let &[props, d0, d1, d2, d3, ref stream @ ..] = input else {
        return Err(Error("Truncated LZMA properties", input.len()));
    };
    if props >= 225 {
        return Err(Error("Invalid LZMA properties", 0));
    }
    let dictionary = u32::from_le_bytes([d0, d1, d2, d3]);
    if !(4096..=MAX_DICTIONARY).contains(&dictionary) {
        return Err(Error("Invalid or oversized LZMA dictionary", 1));
    }
    if stream.len() < 5 {
        return Err(Error("Truncated LZMA range header", input.len()));
    }
    if stream[0] != 0 {
        return Err(Error("Invalid LZMA range header", 5));
    }

    // Unity supplies the uncompressed length separately from the five property bytes.
    let mut reader =
        lzma_rust2::LzmaReader::new_with_props(stream, size as u64, props, dictionary, None)
            .map_err(|_| Error("Invalid LZMA header", 5))?;
    reader.set_relaxed_end_condition(false);
    resize(output, size)?;
    let decoded = reader.read_exact(output);
    // Account for read-ahead. Known-size streams can finish with or without an end marker.
    let (unread, buffered) = reader.into_parts();
    let consumed = input.len() - unread.len() - buffered.len();
    decoded.map_err(|_| Error("Invalid LZMA stream or output length", consumed))?;
    if consumed != input.len() {
        return Err(Error("Trailing LZMA data", consumed));
    }
    Ok(())
}

fn length(input: &[u8], pos: &mut usize, nibble: u8, limit: usize) -> Result<usize, Error> {
    let mut length = usize::from(nibble);
    if nibble == 15 {
        loop {
            let &extra = input.get(*pos).ok_or(Error("Truncated LZ4 length", *pos))?;
            *pos += 1;
            // Validate each extension before a 32-bit decoder can accumulate an overflow.
            length += usize::from(extra);
            if length > limit {
                return Err(Error("Excessive LZ4 length", *pos - 1));
            }
            if extra != 255 {
                break;
            }
        }
    }
    Ok(length)
}

// Check the independent block grammar without expanding any matches. This also
// bounds every length addition in the decoder and rejects a false output size
// before reserving its buffer.
fn validate_lz4(input: &[u8], size: usize) -> Result<(), Error> {
    let mut pos = 0;
    let mut written = 0;
    loop {
        let &token = input.get(pos).ok_or(Error("Missing LZ4 token", pos))?;
        pos += 1;
        let literals = length(input, &mut pos, token >> 4, size - written)?;
        if literals > input.len() - pos || literals > size - written {
            return Err(Error("Invalid LZ4 literal length", pos));
        }
        written += literals;
        pos += literals;
        if pos == input.len() {
            if written != size || literals < size.min(5) {
                return Err(Error("Invalid LZ4 final literals or output length", pos));
            }
            return Ok(());
        }
        let [lo, hi, ..] = input[pos..] else {
            return Err(Error("Truncated LZ4 offset", pos));
        };
        let distance = usize::from(u16::from_le_bytes([lo, hi]));
        if distance == 0 || distance > written {
            return Err(Error("Invalid LZ4 match offset", pos));
        }
        if size - written < 12 {
            return Err(Error("LZ4 match too near the end", pos));
        }
        pos += 2;
        let count = 4 + length(input, &mut pos, token & 15, size - written)?;
        if count > size - written {
            return Err(Error("Excessive LZ4 match length", pos));
        }
        written += count;
    }
}

enum Request {
    Lzma(usize),
    Lz4(usize),
    Texture(texture::Texture),
}

#[derive(Default)]
struct Decoder {
    input: Vec<u8>,
    output: Vec<u8>,
    request: Option<Request>,
    error: Option<Error>,
}

impl Decoder {
    fn prepare(&mut self, kind: u32, packed: usize, size: usize) -> Result<*mut u8, Error> {
        self.request = None;
        if !(1..=3).contains(&kind) {
            return Err(Error("Unsupported block method", 0));
        }
        if !(1..=WINDOW).contains(&packed) || !(1..=WINDOW).contains(&size) {
            return Err(Error("Invalid or oversized block length", 0));
        }
        self.reserve(
            packed,
            if kind == 1 {
                Request::Lzma(size)
            } else {
                Request::Lz4(size)
            },
        )
    }

    fn prepare_texture(
        &mut self,
        kind: u32,
        packed: usize,
        width: usize,
        height: usize,
    ) -> Result<*mut u8, Error> {
        self.request = None;
        let texture = texture::Texture::new(kind, packed, width, height)?;
        self.reserve(packed, Request::Texture(texture))
    }

    fn reserve(&mut self, packed: usize, request: Request) -> Result<*mut u8, Error> {
        self.input.clear();
        resize(&mut self.input, packed)?;
        self.request = Some(request);
        Ok(self.input.as_mut_ptr())
    }

    fn decode(&mut self) -> Result<*const u8, Error> {
        match self.request.take().ok_or(Error("No prepared block", 0))? {
            Request::Texture(texture) => texture.decode(&self.input, &mut self.output)?,
            Request::Lzma(size) => lzma(&self.input, &mut self.output, size)?,
            Request::Lz4(size) => {
                validate_lz4(&self.input, size)?;
                resize(&mut self.output, size)?;
                let written = lz4_flex::block::decompress_into(&self.input, &mut self.output)
                    .map_err(|_| Error("Invalid LZ4 block", 0))?;
                if written != size {
                    return Err(Error("LZ4 output length mismatch", self.input.len()));
                }
            }
        }
        Ok(self.output.as_ptr())
    }
}

// The module owns all buffers. The caller never supplies a pointer or a slice
// length to decode. A prepared request can be consumed only once.
thread_local! {
    static DECODER: RefCell<Decoder> = RefCell::new(Decoder::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn block_prepare(kind: u32, packed: usize, size: usize) -> *mut u8 {
    DECODER.with_borrow_mut(|decoder| {
        let result = decoder.prepare(kind, packed, size);
        decoder.error = result.err();
        result.unwrap_or(ptr::null_mut())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn texture_prepare(
    kind: u32,
    packed: usize,
    width: usize,
    height: usize,
) -> *mut u8 {
    DECODER.with_borrow_mut(|decoder| {
        let result = decoder.prepare_texture(kind, packed, width, height);
        decoder.error = result.err();
        result.unwrap_or(ptr::null_mut())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn block_decode() -> *const u8 {
    DECODER.with_borrow_mut(|decoder| {
        let result = decoder.decode();
        decoder.error = result.err();
        result.unwrap_or(ptr::null())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn block_error() -> *const u8 {
    DECODER.with_borrow(|d| d.error.map_or(ptr::null(), |e| e.0.as_ptr()))
}

#[unsafe(no_mangle)]
pub extern "C" fn block_error_length() -> usize {
    DECODER.with_borrow(|d| d.error.map_or(0, |e| e.0.len()))
}

#[unsafe(no_mangle)]
pub extern "C" fn block_error_offset() -> usize {
    DECODER.with_borrow(|d| d.error.map_or(0, |e| e.1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepare_is_bounded_and_invalidates_the_previous_request() {
        let mut decoder = Decoder::default();
        for (kind, packed, size) in [
            (0, 1, 1),
            (4, 1, 1),
            (2, 0, 1),
            (2, 1, 0),
            (2, WINDOW + 1, 1),
            (2, 1, WINDOW + 1),
            (2, usize::MAX, usize::MAX),
        ] {
            decoder.prepare(2, 2, 1).unwrap();
            decoder.input.copy_from_slice(&[0x10, 65]);
            assert!(decoder.prepare(kind, packed, size).is_err());
            assert_eq!(decoder.decode(), Err(Error("No prepared block", 0)));
        }
        assert!(decoder.output.is_empty());
    }

    #[test]
    fn texture_and_archive_requests_invalidate_each_other() {
        let mut decoder = Decoder::default();
        for (kind, packed, width, height) in [
            (0, 16, 4, 4),
            (3, 15, 4, 4),
            (7, 17, 4, 4),
            (7, 16, 0, 4),
            (7, 16, 4, 0),
            (3, 16, usize::MAX, usize::MAX),
            (3, WINDOW, 1, WINDOW / 4 + 1),
        ] {
            decoder.prepare(1, 1, 1).unwrap();
            assert!(
                decoder
                    .prepare_texture(kind, packed, width, height)
                    .is_err()
            );
            assert!(decoder.decode().is_err());
        }
        decoder.prepare_texture(3, 16, 4, 4).unwrap();
        assert!(decoder.prepare(0, 1, 1).is_err());
        assert!(decoder.decode().is_err());
        assert!(decoder.output.is_empty());
        decoder.prepare_texture(7, 16, 1, 1).unwrap();
        decoder.decode().unwrap();
        assert_eq!(decoder.output, [0; 4]);
        assert!(decoder.decode().is_err());
    }

    #[test]
    fn lz4_overlap_and_single_use_request() {
        let mut decoder = Decoder::default();
        let packed = [0x13, 65, 1, 0, 0x50, 66, 67, 68, 69, 70];
        for kind in [2, 3] {
            decoder.prepare(kind, packed.len(), 13).unwrap();
            decoder.input.copy_from_slice(&packed);
            assert!(decoder.decode().is_ok());
            assert_eq!(decoder.output, b"AAAAAAAABCDEF");
            assert!(decoder.decode().is_err());
        }
    }

    #[test]
    fn invalid_match_positions_and_lengths_never_reserve_output() {
        let mut decoder = Decoder::default();
        for (packed, size) in [
            (&[0x10, 65, 1][..], 13),
            (&[0x10, 65, 0, 0], 13),
            (&[0x10, 65, 2, 0], 13),
            (&[0x10, 65, 1, 0], 12),
            (&[0x1f, 65, 1, 0, 0xff], WINDOW),
            (&[0x1f, 65, 1, 0, 0], 19),
            (&[0x18, 65, 1, 0, 0x20, 66, 67], 15),
            (&[0xf0, 0xff], WINDOW),
        ] {
            decoder.prepare(2, packed.len(), size).unwrap();
            decoder.input.copy_from_slice(packed);
            assert!(decoder.decode().is_err());
            assert!(decoder.decode().is_err());
            assert!(decoder.output.is_empty());
        }
    }

    #[test]
    fn lzma_header_rejects_unreasonable_parameters_before_reserving_output() {
        let mut output = Vec::new();
        for (bytes, position) in [
            (&[225, 0, 0, 8, 0][..], 0),
            (&[93, 0, 0, 0, 0], 1),
            (&[93, 1, 0, 0, 4], 1),
            (&[93, 0, 0, 8, 0, 0], 6),
            (&[93, 0, 0, 8, 0, 1, 0, 0, 0, 0], 5),
        ] {
            assert_eq!(lzma(bytes, &mut output, WINDOW).unwrap_err().1, position);
            assert!(output.is_empty());
        }
    }
}
