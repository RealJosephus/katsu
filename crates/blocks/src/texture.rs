use super::{Error, WINDOW, resize};

enum Format {
    Bc3,
    Bc7,
}

pub(super) struct Texture {
    format: Format,
    width: usize,
    height: usize,
}

impl Texture {
    pub(super) fn new(
        kind: u32,
        packed: usize,
        width: usize,
        height: usize,
    ) -> Result<Self, Error> {
        let format = match kind {
            3 => Format::Bc3,
            7 => Format::Bc7,
            _ => return Err(Error("Unsupported texture format", 0)),
        };
        if width == 0 || height == 0 || width > WINDOW / 4 / height {
            return Err(Error("Invalid or oversized texture dimensions", 0));
        }
        let expected = width.div_ceil(4) * height.div_ceil(4) * 16;
        if packed != expected || packed > WINDOW {
            return Err(Error("Invalid texture block length", 0));
        }
        Ok(Self {
            format,
            width,
            height,
        })
    }

    pub(super) fn decode(&self, input: &[u8], output: &mut Vec<u8>) -> Result<(), Error> {
        let (width, height) = (self.width, self.height);
        resize(output, width * height * 4)?;
        let mut pixels = [0u32; 16];
        let stride = width.div_ceil(4);
        for (index, block) in input.chunks_exact(16).enumerate() {
            match self.format {
                Format::Bc3 => bc3(block, &mut pixels),
                Format::Bc7 => {
                    texture2ddecoder::decode_bc7_block(block, &mut pixels);
                    // The BC7 decoder packs BGRA, the worker exports RGBA.
                    for pixel in &mut pixels {
                        let [b, g, r, a] = pixel.to_le_bytes();
                        *pixel = u32::from_le_bytes([r, g, b, a]);
                    }
                }
            }
            let x = index % stride * 4;
            let y = index / stride * 4;
            for row in 0..4.min(height - y) {
                let start = ((y + row) * width + x) * 4;
                let end = start + 4.min(width - x) * 4;
                for (dest, pixel) in output[start..end]
                    .chunks_exact_mut(4)
                    .zip(&pixels[row * 4..])
                {
                    dest.copy_from_slice(&pixel.to_le_bytes());
                }
            }
        }
        Ok(())
    }
}

fn bc3(data: &[u8], pixels: &mut [u32; 16]) {
    let mut alpha = [0u32; 8];
    alpha[0] = u32::from(data[0]);
    alpha[1] = u32::from(data[1]);
    alpha[7] = 255;
    let count = if alpha[0] > alpha[1] { 7 } else { 5 };
    for i in 1..count {
        alpha[i as usize + 1] = ((count - i) * alpha[0] + i * alpha[1]) / count;
    }

    // BC3 always uses the four-color palette, regardless of RGB565 endpoint order.
    let mut color = [0u32; 4];
    let left = u32::from(u16::from_le_bytes([data[8], data[9]]));
    let right = u32::from(u16::from_le_bytes([data[10], data[11]]));
    for (shift, mask, extra, out) in [(11, 31, 3, 0), (5, 63, 2, 8), (0, 31, 3, 16)] {
        let expand = |word: u32| {
            let channel = (word >> shift) & mask;
            (channel << extra) | (channel >> (8 - 2 * extra))
        };
        let a = expand(left);
        let b = expand(right);
        color[0] |= a << out;
        color[1] |= b << out;
        color[2] |= ((2 * a + b) / 3) << out;
        color[3] |= ((a + 2 * b) / 3) << out;
    }
    let mut rgb = u32::from_le_bytes([data[12], data[13], data[14], data[15]]);
    // Two groups of eight 3-bit indices keep all 48 bits intact on wasm32.
    for (half, bytes) in pixels.chunks_exact_mut(8).zip(data[2..8].chunks_exact(3)) {
        let mut indices = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], 0]);
        for pixel in half {
            *pixel = color[(rgb & 3) as usize] | (alpha[(indices & 7) as usize] << 24);
            indices >>= 3;
            rgb >>= 2;
        }
    }
}
