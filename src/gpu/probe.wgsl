// Pixel-space rectangles become an ordinary vertex stream and four indirect draws.
struct Rectangle {
    bounds: vec4f,
    depth: f32,
    objectId: u32,
}

struct Vertex {
    position: vec3f,
    objectId: u32,
}

@group(0) @binding(0) var<storage, read> rectangles: array<Rectangle>;
@group(0) @binding(1) var<storage, read_write> vertices: array<Vertex>;
@group(0) @binding(2) var<storage, read_write> draws: array<vec4u>;

@compute @workgroup_size(6)
fn prepare(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
    let corners = array<vec2f, 6>(
        vec2f(0, 0), vec2f(1, 0), vec2f(1, 1),
        vec2f(0, 0), vec2f(1, 1), vec2f(0, 1),
    );
    let rect = rectangles[group.x];
    let pixel = mix(rect.bounds.xy, rect.bounds.zw, corners[i]);
    let clip = pixel * vec2f(2.0 / 8.0, -2.0 / 4.0) + vec2f(-1, 1);
    let first = group.x * 6u;
    vertices[first + i] = Vertex(vec3f(clip, rect.depth), rect.objectId);
    if (i == 0u) {
        draws[group.x] = vec4u(6u, 1u, first, 0u);
    }
}

struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) @interpolate(flat, either) objectId: u32,
}

@vertex
fn project(@location(0) position: vec3f, @location(1) objectId: u32) -> Varyings {
    return Varyings(vec4f(position, 1), objectId);
}

struct Sample {
    @location(0) objectId: u32,
    @location(1) color: vec4f,
    @location(2) depth: f32,
}

@fragment
fn shade(input: Varyings) -> Sample {
    let color = select(vec4f(0, 1, 0, 1), vec4f(1, 0, 0, 1), input.objectId == 17u);
    return Sample(input.objectId, color, input.position.z);
}
