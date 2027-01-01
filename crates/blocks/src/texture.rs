use super::{Error, WINDOW, resize};

enum Format {
    Bc1,
    Bc3,
    Bc7,
}

impl Format {
    fn block_bytes(&self) -> usize {
        match self {
            Self::Bc1 => 8,
            Self::Bc3 | Self::Bc7 => 16,
        }
    }
}

pub(super) struct Texture {
    format: Format,
    mask: bool,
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
            1 | 0x101 => Format::Bc1,
            3 | 0x103 => Format::Bc3,
            7 => Format::Bc7,
            _ => return Err(Error("Unsupported texture format", 0)),
        };
        if width == 0 || height == 0 || width > WINDOW / 4 / height {
            return Err(Error("Invalid or oversized texture dimensions", 0));
        }
        let expected = width.div_ceil(4) * height.div_ceil(4) * format.block_bytes();
        if packed != expected || packed > WINDOW {
            return Err(Error("Invalid texture block length", 0));
        }
        Ok(Self {
            format,
            mask: kind & 0x100 != 0,
            width,
            height,
        })
    }

    pub(super) fn decode(&self, input: &[u8], output: &mut Vec<u8>) -> Result<(), Error> {
        let (width, height) = (self.width, self.height);
        resize(output, width * height * 4)?;
        let mut pixels = [0u32; 16];
        let stride = width.div_ceil(4);
        for (index, block) in input.chunks_exact(self.format.block_bytes()).enumerate() {
            match self.format {
                Format::Bc1 => colors(block, true, self.mask, &mut pixels),
                Format::Bc3 => bc3(block, self.mask, &mut pixels),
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
                let (rgba, _) = output[start..end].as_chunks_mut::<4>();
                for (dest, pixel) in rgba.iter_mut().zip(&pixels[row * 4..]) {
                    *dest = pixel.to_le_bytes();
                }
            }
        }
        Ok(())
    }
}

// Match the RGB palette measured on the D3D11 reference adapter for KK
// masks. The two sides of the clip threshold can be one unit
// apart. Ordinary archive expansion retains its original interpolation.
fn mask_mix(a: u32, b: u32, green: bool, midpoint: bool) -> u32 {
    if green {
        let weight = if midpoint { 513 } else { 321 };
        (a * (1024 - weight) + b * weight + 512) >> 10
    } else {
        let (x, y) = (a >> 3, b >> 3);
        if midpoint {
            ((x + y) * 33) >> 3
        } else {
            ((2 * x + y) * 22) >> 3
        }
    }
}

fn colors(data: &[u8], bc1: bool, coverage: bool, pixels: &mut [u32; 16]) {
    // BC3 always uses the four-color palette, regardless of RGB565 endpoint order.
    let left = u32::from(u16::from_le_bytes([data[0], data[1]]));
    let right = u32::from(u16::from_le_bytes([data[2], data[3]]));
    let transparent = bc1 && left <= right;
    let mut color = [if bc1 { 0xff000000 } else { 0 }; 4];
    if transparent {
        color[3] = 0;
    }
    for (shift, mask, extra, out) in [(11, 31, 3, 0), (5, 63, 2, 8), (0, 31, 3, 16)] {
        let expand = |word: u32| {
            let channel = (word >> shift) & mask;
            (channel << extra) | (channel >> (8 - 2 * extra))
        };
        let a = expand(left);
        let b = expand(right);
        color[0] |= a << out;
        color[1] |= b << out;
        if coverage {
            color[2] |= mask_mix(a, b, shift == 5, transparent) << out;
            if !transparent {
                color[3] |= mask_mix(b, a, shift == 5, false) << out;
            }
        } else if transparent {
            color[2] |= ((a + b) / 2) << out;
        } else {
            color[2] |= ((2 * a + b) / 3) << out;
            color[3] |= ((a + 2 * b) / 3) << out;
        }
    }
    let mut rgb = u32::from_le_bytes([data[4], data[5], data[6], data[7]]);
    for pixel in pixels {
        *pixel = color[(rgb & 3) as usize];
        rgb >>= 2;
    }
}

fn bc3(data: &[u8], coverage: bool, pixels: &mut [u32; 16]) {
    colors(&data[8..], false, coverage, pixels);
    let mut alpha = [0u32; 8];
    alpha[0] = u32::from(data[0]);
    alpha[1] = u32::from(data[1]);
    alpha[7] = 255;
    let count = if alpha[0] > alpha[1] { 7 } else { 5 };
    if coverage {
        // The reference sampler uses fixed-point interpolation with
        // symmetric weights. Iris compositing also uses the alpha channel.
        let weights: &[u32] = if count == 7 {
            &[289, 578, 892, 1156, 1470, 1759]
        } else {
            &[385, 770, 1278, 1663]
        };
        for (i, &weight) in weights.iter().enumerate() {
            alpha[i + 2] = ((2048 - weight) * alpha[0] + weight * alpha[1] + 1024) >> 11;
        }
    } else {
        for i in 1..count {
            alpha[i as usize + 1] = ((count - i) * alpha[0] + i * alpha[1]) / count;
        }
    }
    // Two groups of eight 3-bit indices keep all 48 bits intact on wasm32.
    let (halves, _) = pixels.as_chunks_mut::<8>();
    let (groups, _) = data[2..8].as_chunks::<3>();
    for (half, &[a, b, c]) in halves.iter_mut().zip(groups) {
        let mut indices = u32::from_le_bytes([a, b, c, 0]);
        for pixel in half {
            *pixel |= alpha[(indices & 7) as usize] << 24;
            indices >>= 3;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coverage_palettes_preserve_clipped_rows_and_mode_order() {
        let mut output = Vec::new();
        let block = [0, 0, 255, 255, 0xe4, 0x1b, 0, 0];
        for (kind, midpoint) in [(1, 127), (0x101, 128)] {
            Texture::new(kind, block.len(), 3, 2)
                .unwrap()
                .decode(&block, &mut output)
                .unwrap();
            let (rgba, _) = output.as_chunks::<4>();
            assert_eq!(rgba.len(), 6);
            assert_eq!(rgba[2], [127, midpoint, 127, 255]);
            assert_eq!(rgba[3], [0; 4]);
            assert_eq!(rgba[4], rgba[2]);
            assert_eq!(rgba[5], [255; 4]);
        }
        assert!(Texture::new(0x107, 16, 4, 4).is_err());
        assert!(Texture::new(0x103, 8, 4, 4).is_err());
    }

    #[test]
    fn mask_alpha_interpolates_both_endpoint_orders_and_preserves_explicit_values() {
        for (a, b, expected) in [
            (0, 255, [0, 255, 48, 96, 159, 207, 0, 255]),
            (255, 0, [255, 0, 219, 183, 144, 111, 72, 36]),
            (64, 64, [64, 64, 64, 64, 64, 64, 0, 255]),
        ] {
            let mut data = [0; 16];
            data[..5].copy_from_slice(&[a, b, 0x88, 0xc6, 0xfa]);
            let mut pixels = [0; 16];
            bc3(&data, true, &mut pixels);
            assert_eq!(pixels.map(|p| p >> 24)[..8], expected);
        }
    }
}
