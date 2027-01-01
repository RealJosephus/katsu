struct Layers {
    primary: vec4f,
    secondary: vec4f,
    first: vec4f,
    second: vec4f,
    cheek: vec4f, // body tan
    lip: vec4f,   // body nail color
    mole: vec4f,
    paint1: vec4f,
    paint2: vec4f,
    cheekUV: vec4f,
    lipUV: vec4f,
    moleUV: vec4f,
    mainST: vec4f,
    maskST: vec4f,
    paintST: vec4f,
    firstST: vec4f,
    secondST: vec4f,
    cheekST: vec4f,
    lipST: vec4f,
    moleST: vec4f,
}

@group(0) @binding(0) var<uniform> layers: Layers;
@group(0) @binding(3) var maskSampler: sampler;
@group(0) @binding(4) var mask: texture_2d<f32>;
@group(0) @binding(5) var paintSampler: sampler;
@group(0) @binding(6) var paintMask: texture_2d<f32>;
@group(0) @binding(7) var firstSampler: sampler;
@group(0) @binding(8) var first: texture_2d<f32>;
@group(0) @binding(9) var secondSampler: sampler;
@group(0) @binding(10) var second: texture_2d<f32>;
@group(0) @binding(11) var cheekSampler: sampler;
@group(0) @binding(12) var cheek: texture_2d<f32>;
@group(0) @binding(13) var lipSampler: sampler;
@group(0) @binding(14) var lip: texture_2d<f32>;
@group(0) @binding(15) var moleSampler: sampler;
@group(0) @binding(16) var mole: texture_2d<f32>;

// Preserve the two rounding points before rotation. Recentering first
// changes which texels the original paint pass samples.
fn scaleAt(uv: vec2f, placement: vec4f) -> vec2f {
    let radius = 2.0 - 2.0 * placement.w;
    return fma(uv + placement.xy, vec2f(radius + radius), vec2f(0.5 - radius));
}

fn place(uv: vec2f, placement: vec4f) -> vec2f {
    let angle = placement.z * 6.28318530718;
    let c = cos(angle);
    let s = sin(angle);
    let local = scaleAt(uv, placement) - 0.5;
    return mat2x2f(c, -s, s, c) * local + 0.5;
}

fn adjust(uv: vec2f, shape: vec4f) -> vec2f {
    let scale = 1.0 - shape.zw;
    return fma(uv + shape.xy, scale, -scale) + 0.5;
}

fn over(background: vec3f, texel: vec4f, tint: vec4f, amount: f32) -> vec3f {
    let delta = fma(texel.rgb, tint.rgb, -background);
    return fma(vec3f(texel.a * tint.a * amount), delta, background);
}

fn paint(uv: vec2f, color: vec3f) -> vec3f {
    let gate = textureSample(paintMask, paintSampler, transform(uv, layers.paintST)).r;
    let u = transform(place(uv, layers.paint1), layers.firstST);
    let v = transform(place(uv, layers.paint2), layers.secondST);
    let a = textureSample(first, firstSampler, u);
    let b = textureSample(second, secondSampler, v);
    return over(over(color, a, layers.first, gate), b, layers.second, gate);
}

@fragment
fn face(p: Pixel) -> @location(0) vec4f {
    let image = textureSample(base, mainSampler, transform(p.uv, layers.mainST)).rgb;
    let m = textureSample(mask, maskSampler, transform(p.uv, layers.maskST)).rgb;
    let primary = mix(vec3f(1.0), layers.primary.rgb, m.r);
    let secondary = mix(vec3f(1.0), layers.secondary.rgb, m.g);
    let color = image * max(primary * secondary, vec3f(m.b));
    let u = transform(adjust(p.uv, layers.cheekUV), layers.cheekST);
    let v = transform(adjust(p.uv, layers.lipUV), layers.lipST);
    let a = textureSample(cheek, cheekSampler, u);
    let b = textureSample(lip, lipSampler, v);
    let baseColor = over(over(color, a, layers.cheek, 1.0), b, layers.lip, 1.0);
    let dyed = paint(p.uv, baseColor);
    let mark = transform(scaleAt(p.uv, layers.moleUV), layers.moleST);
    let spot = textureSample(mole, moleSampler, mark);
    return vec4f(over(dyed, spot, layers.mole, 1.0), 1.0);
}

@fragment
fn body(p: Pixel) -> @location(0) vec4f {
    let image = textureSample(base, mainSampler, transform(p.uv, layers.mainST)).rgb;
    let m = textureSample(mask, maskSampler, transform(p.uv, layers.maskST)).rgb;
    let tan = textureSample(cheek, cheekSampler, transform(p.uv, layers.cheekST)).r;
    let primary = mix(layers.cheek.rgb, layers.primary.rgb, max(tan, 1.0 - layers.cheek.a));
    let secondary = mix(vec3f(1.0), layers.secondary.rgb, m.g * layers.secondary.a);
    let dyed = paint(p.uv, image * primary * secondary);
    return vec4f(dyed * mix(vec3f(1.0), layers.lip.rgb, m.b), 1.0);
}
