struct Colors {
    primary: vec4f,
    secondary: vec4f,
}

@group(0) @binding(0) var<uniform> colors: Colors;

// Only the red channel controls the blend. The output is always opaque.
@fragment
fn sclera(p: Pixel) -> @location(0) vec4f {
    let mask = textureSample(base, mainSampler, p.uv).r;
    return vec4f(mix(colors.secondary.rgb, colors.primary.rgb, mask), 1.0);
}
