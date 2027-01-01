override encodeOutput: bool = true;
override halfOutput: bool = false;
override frontHair: bool = false;
override eyeLayer: bool = false;
override noseLine: bool = false;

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

struct View {
    clip: mat4x4f,
    direction: vec4f,
    gain: vec4f,
    rampST: vec4f,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(2) var rampSampler: sampler;
@group(0) @binding(3) var ramp: texture_2d<f32>;
@group(1) @binding(0) var<uniform> surface: Surface;
@group(1) @binding(1) var filtering: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var coverage: texture_2d<f32>;
@group(1) @binding(4) var palette: texture_2d<f32>;
@group(1) @binding(5) var maskSampler: sampler;

@group(2) @binding(0) var<uniform> shadowTint: vec4f;
@group(2) @binding(1) var shadowSampler: sampler;
@group(2) @binding(2) var shadowMap: texture_2d<f32>;

struct Vertex {
    @builtin(position) @invariant position: vec4f,
    @location(0) uv: vec2f,
    @location(1) shadowUV: vec2f,
    @location(2) normal: vec3f,
}

@vertex
fn project(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f,
           @location(3) shadowUV: vec2f) -> Vertex {
    return Vertex(view.clip * vec4f(position, 1.0), uv, shadowUV, normal);
}

// Skin coverage is independent of the composited base texture's alpha.
// The two controls apply separately before taking the minimum.
fn skinCoverage(uv: vec2f) -> f32 {
    let st = surface.maskST;
    let mask = textureSample(coverage, maskSampler, uv * st.xy + st.zw).rg;
    let keep = max(mask, 1.0 - surface.channels);
    return min(keep.x, keep.y);
}

@fragment
fn cutout(@location(0) uv: vec2f) {
    if skinCoverage(uv) < 0.5 { discard; }
}

@fragment
fn baseColor(input: Vertex) -> @location(0) vec4f {
    if surface.specialEye != 0u {
        let p = input.uv - 0.5;
        let t = surface.scaleOffset;
        let uv = mat2x2f(t.x, t.y, -t.y, t.x) * p + 0.5;
        let sample = textureSampleLevel(albedo, filtering, vec2f(uv.x, uv.y * t.z + t.w), 0.0);
        if sample.a < 0.5 { discard; }
        return vec4f(sample.rgb, 1.0);
    }
    let source = input.uv * surface.scaleOffset.xy + surface.scaleOffset.zw;
    let mainUV = select(vec2f(source.x, 1.0 - source.y), source, surface.archiveRows != 0u);
    let color = textureSample(albedo, filtering, mainUV);
    if noseLine {
        return vec4f(surface.tint.rgb * (1.0 - color.r) + color.g, surface.tint.a * color.a);
    }
    let uv = vec2f(input.uv.x, 1.0 - input.uv.y);
    var opacity: f32;
    if surface.skin != 0u {
        opacity = skinCoverage(input.uv);
    } else {
        let mask = textureSample(coverage, filtering, uv);
        opacity = select(min(color.a, min(mask.r, mask.g)), color.a * mask.r, frontHair);
    }
    let weights = textureSample(palette, filtering, uv);
    if frontHair {
        if opacity < 0.5 { discard; }
        var tint = surface.tint.rgb;
        if surface.usePalette != 0u {
            tint = mix(vec3f(1.0), tint, weights.r);
            tint = mix(tint, surface.second.rgb, weights.g);
            tint = mix(tint, surface.third.rgb, weights.b);
        }
        return vec4f(color.rgb * tint, opacity);
    }
    if eyeLayer {
        var rgb = surface.tint.rgb * color.rgb;
        if view.direction.w != 0.0 {
            let cosine = dot(normalize(input.normal), view.direction.xyz);
            let coord = cosine * view.rampST.xy + view.rampST.zw;
            let weight = textureSample(ramp, rampSampler, coord).r;
            rgb *= mix(surface.shade.rgb, vec3f(1.0), weight) * view.gain.rgb;
        }
        if color.a < 0.5 { discard; }
        return vec4f(rgb, color.a);
    }
    if opacity < 0.5 { discard; }
    var result = surface.tint * color;
    if surface.usePalette != 0u {
        if weights.a < 0.5 { discard; }
        result = mix(mix(surface.tint, surface.second, weights.g), surface.third, weights.b);
    }
    if shadowTint.a > 0.0 {
        let layer = shadowTint * textureSampleLevel(shadowMap, shadowSampler, input.shadowUV, 0.0);
        result = mix(result, layer, layer.a);
    }
    return vec4f(result.rgb, 1.0);
}

// Apply the display transfer once, after all additive passes.
@group(0) @binding(1) var composite: texture_2d<f32>;

@vertex
fn screen(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return vec4f(2.0 * uv - 1.0, 0.0, 1.0);
}

@fragment
fn present(@builtin(position) p: vec4f) -> @location(0) vec4f {
    let row = i32(textureDimensions(composite).y) - 1 - i32(p.y);
    let result = textureLoad(composite, vec2i(i32(p.x), row), 0);
    if !encodeOutput { return result; }
    let encoded = select(1.055 * pow(max(result.rgb, vec3f(0.0)), vec3f(1.0/2.4)) - 0.055,
                         12.92 * result.rgb, result.rgb <= vec3f(0.0031308));
    if halfOutput {
        // Some render targets truncate on store. Round the display transfer
        // to the nearest half first, including the fixed subnormal spacing.
        let exponent = max(frexp(encoded).exp, vec3i(-13)) - vec3i(11);
        return vec4f(ldexp(round(ldexp(encoded, -exponent)), exponent), result.a);
    }
    return vec4f(encoded, result.a);
}

struct HighlightVertex {
    @builtin(position) @invariant position: vec4f,
    @location(0) color: vec3f,
}

@vertex
fn projectHighlight(@location(0) position: vec3f, @location(2) color: vec4f) -> HighlightVertex {
    return HighlightVertex(view.clip * vec4f(position, 1.0), color.rgb);
}

@fragment
fn highlight(input: HighlightVertex) -> @location(0) vec4f {
    return vec4f(input.color, 0.0);
}
