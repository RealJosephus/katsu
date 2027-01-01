@group(2) @binding(0) var screenShadow: texture_2d<f32>;

struct Vertex {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) normal: vec3f,
}

@vertex
fn project(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f) -> Vertex {
    return Vertex(view.clip * vec4f(p, 1.0), uv, n);
}

@fragment
fn forward(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let main = textureSample(albedo, filtering, transform(v.uv, surface.scaleOffset));
    let nl = dot(unit(v.normal), view.direction.xyz);
    var band = textureSample(ramp, rampSampler, transform(vec2f(nl), view.rampST)).r;
    if surfaceCoverage(v.uv, main.a, front) < 0.5 { discard; }
    if surface.shade.w != 0.0 {
        let pixel = min(vec2u(v.clip.xy), textureDimensions(screenShadow) - 1u);
        band *= textureLoad(screenShadow, pixel, 0).r;
    }

    // The overlay uses the adjusted shadow. The light floor uses the
    // original RGB, independent of the scene's other shadow controls.
    let hs = hueSaturation(main.rgb);
    let shadow = shadowOverlay(0.8 * tint(hs.x, 0.5 * hs.y), surface.shade.rgb);
    let gain = max(view.lineGain.rgb, view.emblemShadow.rgb);
    return vec4f(main.rgb * mix(shadow, vec3f(1.0), band) * gain, 1.0);
}
