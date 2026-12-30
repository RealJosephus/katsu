struct Surface {
    tint: vec4f,
    second: vec4f,
    third: vec4f,
    scaleOffset: vec4f,
    usePalette: u32,
}

@group(0) @binding(0) var<uniform> clip: mat4x4f;
@group(1) @binding(0) var<uniform> surface: Surface;
@group(1) @binding(1) var filtering: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var coverage: texture_2d<f32>;

struct Vertex {
    @builtin(position) @invariant position: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn project(@location(0) position: vec3f, @location(2) uv: vec2f) -> Vertex {
    return Vertex(clip * vec4f(position, 1.0), uv);
}

@fragment
fn baseColor(input: Vertex) -> @location(0) vec4f {
    let source = input.uv * surface.scaleOffset.xy + surface.scaleOffset.zw;
    let color = textureSample(albedo, filtering, vec2f(source.x, 1.0 - source.y));
    let mask = textureSample(coverage, filtering, vec2f(input.uv.x, 1.0 - input.uv.y));
    if min(color.a, min(mask.r, mask.g)) < 0.5 { discard; }
    var result = surface.tint * color;
    if surface.usePalette != 0u {
        result = mix(mix(surface.tint, surface.second, color.g), surface.third, color.b);
    }
    let encoded = select(1.055 * pow(max(result.rgb, vec3f(0.0)), vec3f(1.0/2.4)) - 0.055,
                         12.92 * result.rgb, result.rgb <= vec3f(0.0031308));
    return vec4f(encoded, 1.0);
}
