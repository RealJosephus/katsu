struct Surface {
    tint: vec4f,
    second: vec4f,
    third: vec4f,
    scaleOffset: vec4f,
    usePalette: u32,
    specialEye: u32,
    archiveRows: u32,
    skin: u32,
    shade: vec4f,
    maskST: vec4f,
    channels: vec2f,
}

@group(1) @binding(0) var<uniform> surface: Surface;
@group(1) @binding(1) var filtering: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var coverage: texture_2d<f32>;
@group(1) @binding(4) var palette: texture_2d<f32>;
@group(1) @binding(5) var maskSampler: sampler;

// Skin coverage is independent of the composited base texture's alpha.
// The two controls apply separately before taking the minimum.
fn skinCoverage(uv: vec2f) -> f32 {
    let st = surface.maskST;
    let mask = textureSample(coverage, maskSampler, uv * st.xy + st.zw).rg;
    let keep = max(mask, 1.0 - surface.channels);
    return min(keep.x, keep.y);
}
