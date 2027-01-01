struct Iris {
    clip: mat4x4f,
    world: mat4x4f,
    bind: mat4x4f,
    eye: vec4f,
    rotation: vec4f,
    mainST: vec4f,
    expressionST: vec4f,
    upperST: vec4f,
    lowerST: vec4f,
    upperColor: vec4f,
    lowerColor: vec4f,
    shade: vec4f,
    direction: vec4f,
    gain: vec4f,
}
@group(0) @binding(0) var<uniform> iris: Iris;
@group(0) @binding(1) var filtering: sampler;
@group(0) @binding(2) var base: texture_2d<f32>;
@group(0) @binding(3) var upper: texture_2d<f32>;
@group(0) @binding(4) var lower: texture_2d<f32>;
@group(0) @binding(5) var expression: texture_2d<f32>;

struct Vertex {
    @builtin(position) @invariant position: vec4f,
    @location(0) uv: vec2f,
    @location(1) world: vec3f,
    @location(2) tangent: vec3f,
    @location(3) bitangent: vec3f,
    @location(4) normal: vec3f,
}

@vertex
fn project(@location(0) position: vec3f, @location(1) normal: vec3f,
           @location(2) uv: vec2f, @location(3) tangent: vec4f) -> Vertex {
    let pose = iris.world * iris.bind;
    let linear = mat3x3f(pose[0].xyz, pose[1].xyz, pose[2].xyz);
    let t = normalize(linear * tangent.xyz);
    let b = cross(normal, t) * (tangent.w * sign(determinant(linear)));
    return Vertex(iris.clip * vec4f(position, 1.0), uv, position, t, b, normal);
}

fn map(uv: vec2f, st: vec4f, archive: bool) -> vec2f {
    let p = uv * st.xy + st.zw;
    return select(vec2f(p.x, 1.0 - p.y), p, archive);
}

@fragment
fn baseColor(input: Vertex) -> @location(0) vec4f {
    let r = iris.rotation.xy;
    let uv = mat2x2f(r.x, r.y, -r.y, r.x) * (input.uv - 0.5) + 0.5;
    // Archive and painted layers start at V=0. PNG rows start at the top.
    let rows = u32(iris.shade.w);
    let color = textureSample(base, filtering, map(uv, iris.mainST, (rows & 1u) != 0u));
    let a = textureSample(upper, filtering, map(input.uv, iris.upperST, (rows & 2u) != 0u)).a;
    let b = textureSample(lower, filtering, map(input.uv, iris.lowerST, (rows & 4u) != 0u)).a;
    var light = max(a * iris.upperColor, b * iris.lowerColor);
    light.a *= iris.rotation.w;
    var mark = vec4f(0.0);
    if iris.eye.w != 0.0 {
        let ray = normalize(input.world - iris.eye.xyz);
        let shift = vec2f(dot(ray, input.tangent), dot(ray, input.bitangent));
        let p = input.uv + 0.06 * shift;
        let st = iris.expressionST;
        // The archive stores rows starting at V=0, unlike the PNG layers.
        mark = textureSample(expression, filtering, p * st.xy + st.zw);
        mark.a *= iris.rotation.z;
    }
    let painted = mix(color.rgb, mark.rgb, mark.a);
    var rgb = mix(painted, light.rgb, light.a);
    if iris.direction.w != 0.0 {
        let cosine = dot(normalize(input.normal), iris.direction.xyz);
        let weight = saturate(max(cosine, 0.0) + light.a + mark.a);
        rgb = saturate(rgb * mix(iris.shade.rgb, vec3f(1.0), weight) * iris.gain.rgb);
    }
    return vec4f(rgb, max(light.a, max(color.a, mark.a)));
}
