struct Surface {
    tint: vec4f,
    second: vec4f,
    third: vec4f,
    scaleOffset: vec4f,
    usePalette: u32,
    specialEye: u32,
    archiveRows: u32,
    coverageMode: u32, // default, skin, garment, emblem, eye caster
    shade: vec4f, // eye tint or adjusted emblem shadow, emblem shadow reception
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

// Garments clip against the composited alpha as well as both mask
// channels. Emblems use their own alpha curve and are single-sided.
fn surfaceCoverage(uv: vec2f, alpha: f32, front: bool) -> f32 {
    if surface.coverageMode == 4u {
        return select(0.0, alpha, front);
    }
    if surface.coverageMode == 3u {
        return select(0.0, round(pow(alpha, 0.3)), front);
    }
    let mask = skinCoverage(uv);
    return select(mask, min(mask, alpha), surface.coverageMode == 2u);
}
