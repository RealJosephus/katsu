struct View {
    clip: mat4x4f,
    direction: vec4f,
    gain: vec4f,
    rampST: vec4f,
    eyeWidth: vec4f,
    rim: vec4f,
    lineGain: vec4f, // direct gain before the ambient floor, also used by emblems
    shadow: vec4f,
    ink: vec4f,
    face: vec4f, // normal adjustment, shadow adjustment, hide eye makeup, material time in seconds
    emblemShadow: vec4f,
    direct: vec4f, // linear light color, including intensity
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(2) var rampSampler: sampler;
@group(0) @binding(3) var ramp: texture_2d<f32>;
