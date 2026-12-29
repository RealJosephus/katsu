struct Camera {
    clip: mat4x4f,
    right: vec4f,
    up: vec4f,
    forward: vec4f,
    selected: u32,
    mode: u32,
}

@group(0) @binding(0) var<uniform> camera: Camera;

struct Vertex {
    @builtin(position) @invariant position: vec4f,
    @location(0) normal: vec3f,
    @location(1) @interpolate(flat, either) objectId: u32,
}

@vertex
fn project(
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @builtin(instance_index) objectId: u32,
) -> Vertex {
    let clip = camera.clip * vec4f(position, 1.0);
    let view = vec3f(
        dot(normal, camera.right.xyz),
        dot(normal, camera.up.xyz),
        dot(normal, camera.forward.xyz),
    );
    return Vertex(clip, view, objectId);
}

struct Sample {
    @location(0) color: vec4f,
    @location(1) objectId: u32,
    @location(2) depth: f32,
}

@fragment
fn inspect(input: Vertex) -> Sample {
    let n = input.normal * inverseSqrt(max(1e-14, dot(input.normal, input.normal)));
    let selected = input.objectId == camera.selected;
    let key = max(0.0, dot(n, normalize(vec3f(-0.55, 0.83, -0.75))));
    let fill = max(0.0, dot(n, normalize(vec3f(0.8, 0.3, -0.35))));
    let edge = pow(clamp(1.0 - abs(n.z), 0.0, 1.0), 3.0);
    let tint = select(vec3f(0.69,0.78,0.88), vec3f(0.28,0.94,0.78), selected);
    let light = 0.29 + 0.64 * key + 0.24 * fill;
    var color = tint * light + edge * vec3f(0.10, 0.15, 0.19);
    if camera.mode == 1u {
        color = n * 0.5 + 0.5;
    }
    if camera.mode == 2u {
        let phase = f32(input.objectId % 1024u) * 2.399963;
        let palette = vec3f(0.64) + 0.3 * cos(vec3f(phase) + vec3f(0.0, 2.1, 4.2));
        color = palette * select(light, 1.2, selected);
    }
    return Sample(vec4f(color, 1.0), input.objectId, input.position.z);
}
