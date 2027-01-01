struct Pigment {
    primary: vec4f,
    secondary: vec4f,
    gradient: vec4f, // vertical offset, scale control, blend
}
@group(0) @binding(0) var<uniform> pigment: Pigment;
@group(0) @binding(3) var gradientSampler: sampler;
@group(0) @binding(4) var gradientMap: texture_2d<f32>;

// Color burn below the midpoint and color dodge above it. Define the
// saturated endpoint results explicitly to avoid evaluating zero divisors.
fn vividLight(tint: vec3f, value: f32) -> vec3f {
    if value <= 0.0 { return vec3f(0.0); }
    if value >= 1.0 { return select(vec3f(0.0), vec3f(1.0), tint > vec3f(0.0)); }
    if value <= 0.5 {
        return saturate(1.0 - (1.0 - tint) * 0.5 / value);
    }
    return saturate(tint / (2.0 * (1.0 - value)));
}

@fragment
fn iris(p: Pixel) -> @location(0) vec4f {
    let g = pigment.gradient;
    let radius = 1.0 - g.y;
    let uv = (p.uv + vec2f(0.0, g.x)) * (2.0 * radius) + (0.5 - radius);
    let mask = textureSample(gradientMap, gradientSampler, uv).r;
    let tint = mix(pigment.secondary.rgb, pigment.primary.rgb, mask);
    let pattern = textureSample(base, mainSampler, p.uv);
    let color = mix(pattern.r * tint, vividLight(tint, pattern.r), g.z);
    return vec4f(color, pattern.a * pigment.primary.a);
}
