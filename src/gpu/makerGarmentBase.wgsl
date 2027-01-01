struct Dyes {
    colors: array<vec4f, 3>,
    accents: array<vec4f, 3>,
    horizontal: vec4f,
    vertical: vec4f,
    mainST: vec4f,
    maskST: vec4f,
    patternST: array<vec4f, 3>,
}

@group(0) @binding(0) var<uniform> dyes: Dyes;
@group(0) @binding(3) var maskSampler: sampler;
@group(0) @binding(4) var mask: texture_2d<f32>;
@group(0) @binding(5) var firstSampler: sampler;
@group(0) @binding(6) var first: texture_2d<f32>;
@group(0) @binding(7) var secondSampler: sampler;
@group(0) @binding(8) var second: texture_2d<f32>;
@group(0) @binding(9) var thirdSampler: sampler;
@group(0) @binding(10) var third: texture_2d<f32>;

fn dye(uv: vec2f, i: u32, pattern: texture_2d<f32>, filtering: sampler) -> vec3f {
    let control = vec2f(dyes.horizontal[i], dyes.vertical[i]);
    let coord = transform(uv * (20.0 - 19.0 * control), dyes.patternST[i]);
    let amount = textureSample(pattern, filtering, coord).r;
    let accent = dyes.accents[i];
    // Keep the original multiply-add. Rounding the product first can cross
    // an sRGB byte boundary and change the following mip levels.
    let weight = max(amount, 1.0 - accent.a);
    return fma(vec3f(weight), dyes.colors[i].rgb - accent.rgb, accent.rgb);
}

@fragment
fn garment(p: Pixel) -> @location(0) vec4f {
    let main = textureSample(base, mainSampler, transform(p.uv, dyes.mainST));
    let zones = textureSample(mask, maskSampler, transform(p.uv, dyes.maskST)).rgb;
    // Overlapping channels are applied successively, with blue last.
    let red = dye(p.uv, 0u, first, firstSampler);
    let green = dye(p.uv, 1u, second, secondSampler);
    let blue = dye(p.uv, 2u, third, thirdSampler);
    let a = 1.0 + zones.r * (red - 1.0);
    let b = a + zones.g * (green - a);
    let multiplier = b + zones.b * (blue - b);
    return vec4f(saturate(main.rgb) * multiplier, main.a);
}
