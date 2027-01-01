@group(0) @binding(1) var mainSampler: sampler;
@group(0) @binding(2) var base: texture_2d<f32>;

struct Pixel {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn cover(@builtin(vertex_index) i: u32) -> Pixel {
    let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return Pixel(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), uv);
}

fn transform(uv: vec2f, st: vec4f) -> vec2f {
    return uv * st.xy + st.zw;
}

// The render target is shaded in linear space, but automatic mipmaps
// average the stored sRGB bytes. Reduction views use the UNORM format.
@fragment
fn reduce(p: Pixel) -> @location(0) vec4f {
    return textureSampleLevel(base, mainSampler, p.uv, 0.0);
}
