struct Caster {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
}

struct LightProjection {
    clip: mat4x4f,
    bias: f32,
    nearClamp: f32,
}

@group(0) @binding(0) var<uniform> light: LightProjection;

// The caster uses the original surface, including the back faces. Apply
// the homogeneous depth bias before clamping to the light's near plane.
@vertex
fn projectCaster(@location(0) p: vec3f, @location(2) uv: vec2f) -> Caster {
    var clip = light.clip * vec4f(p, 1.0);
    let z = clip.z + saturate(light.bias / clip.w);
    clip.z = mix(z, max(z, 0.0), light.nearClamp);
    return Caster(clip, uv);
}
