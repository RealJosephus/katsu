struct Vertex {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) world: vec3f,
    @location(2) normal: vec3f,
    @location(3) tangent: vec3f,
    @location(4) bitangent: vec3f,
}

@vertex
fn project(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
           @location(3) t: vec4f) -> Vertex {
    let b = unit(cross(n, t.xyz) * t.w);
    return Vertex(view.clip * vec4f(p, 1.0), uv, p, n, t.xyz, b);
}
