struct Item {
    first: vec4f,
    second: vec4f,
    third: vec4f,
    shadow: vec4f, // shadow tint, receive shadows
    rim: vec4f, // rim color, intensity
    shine: vec4f, // height, power, direct highlight, rim exponent control
    response: vec4f, // shadow extension, alternate extension, ramp override, line scale
    routing: vec4f, // detail to ink, detail to ramp
    clock: vec4f,
    mainST: vec4f,
    detailST: vec4f,
    colorST: vec4f,
    normalST: vec4f,
    lineST: vec4f,
    alternateST: vec4f,
}

@group(1) @binding(0) var<uniform> item: Item;
@group(1) @binding(1) var mainSampler: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var detailSampler: sampler;
@group(1) @binding(4) var detail: texture_2d<f32>;
@group(1) @binding(5) var colorSampler: sampler;
@group(1) @binding(6) var colors: texture_2d<f32>;
@group(1) @binding(7) var normalSampler: sampler;
@group(1) @binding(8) var normals: texture_2d<f32>;
@group(1) @binding(9) var lineSampler: sampler;
@group(1) @binding(10) var lines: texture_2d<f32>;
@group(1) @binding(11) var alternateSampler: sampler;
@group(1) @binding(12) var alternate: texture_2d<f32>;
@group(2) @binding(0) var screenShadow: texture_2d<f32>;

struct Vertex {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) world: vec3f,
    @location(2) normal: vec3f,
    @location(3) tangent: vec3f,
    @location(4) bitangent: vec3f,
}

struct Shell {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn project(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
           @location(3) t: vec4f) -> Vertex {
    let b = unit(cross(n, t.xyz) * t.w);
    return Vertex(view.clip * vec4f(p, 1.0), uv, p, n, t.xyz, b);
}

@vertex
fn expand(@location(0) p: vec3f, @location(2) uv: vec2f, @location(4) outward: vec3f) -> Shell {
    let mask = textureSampleLevel(detail, detailSampler, transform(uv, item.detailST), 0.0).b;
    let width = view.eyeWidth.w * 0.005 * (0.3 + 0.1 * distance(p, view.eyeWidth.xyz));
    let offset = saturate(width) * (1.0 - mask) * item.response.w;
    return Shell(view.clip * vec4f(p + outward * offset, 1.0), uv);
}

fn primary(uv: vec2f) -> vec4f {
    return textureSample(albedo, mainSampler, transform(uv, item.mainST));
}

@fragment
fn cutout(v: Shell) {
    if primary(v.uv).a < 0.25 { discard; }
}

struct Paint {
    base: vec3f,
    shade: vec3f,
    ink: vec3f,
    detail: vec3f,
    alternate: f32,
    stroke: f32,
}

fn paint(uv: vec2f, main: vec3f) -> Paint {
    let mask = textureSample(detail, detailSampler, transform(uv, item.detailST)).rgb;
    let weights = textureSample(colors, colorSampler, transform(uv, item.colorST)).rgb;
    let first = mix(vec3f(1.0), item.first.rgb, weights.r);
    let dye = mix(mix(first, item.second.rgb, weights.g), item.third.rgb, weights.b);

    let angle = view.face.w * item.clock.w * item.clock.z;
    let x = vec2f(cos(angle), sin(angle));
    let p = uv - item.clock.xy;
    let rotated = vec2f(dot(x, p), dot(vec2f(-x.y, x.x), p)) + item.clock.xy;
    let blue = textureSample(lines, lineSampler, transform(rotated, item.lineST)).b;
    let line = textureSample(lines, lineSampler, transform(uv, item.lineST)).rg;
    let base = main * dye * (1.0 - blue);
    let other = mix(mix(line.r, mask.r, item.routing.y), 1.0, item.response.z);
    let scale = 0.33 + 0.67 * saturate(2.0 - item.response.y - other);
    let shade = shadowTint(hueSaturation(base * item.shadow.rgb), 0.5) * scale;
    let ink = lineColor(base * view.ink.rgb * shade);
    return Paint(base, shade, ink, mask, other, mix(line.g, mask.b, item.routing.x));
}

@fragment
fn outline(v: Shell) -> @location(0) vec4f {
    let main = primary(v.uv);
    let color = paint(v.uv, main.rgb);
    if main.a < 0.25 { discard; }
    return vec4f(color.ink, 0.0);
}

fn highlight(v: Vertex, eye: vec3f, nh: f32, red: f32) -> f32 {
    let offset = vec2f(dot(v.tangent, eye), dot(v.bitangent, eye)) * (0.9 * (item.shine.x - 1.0));
    let gloss = textureSample(detail, detailSampler, transform(v.uv + offset, item.detailST)).r;
    let power = item.shine.y;
    // At zero power the original highlight drops its painted term on
    // the unlit side. Avoid relying on pow(0, 0) across GPU backends.
    if power == 0.0 && nh == 0.0 { return 0.0; }
    var direct = 0.0;
    if power > 0.0 {
        direct = (5.0 * pow(nh, 256.0 * power) - 4.0) * power;
    }
    return mix(saturate(gloss * gloss + direct), saturate(direct) * red, item.shine.z);
}

@fragment
fn forward(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let main = primary(v.uv);
    let color = paint(v.uv, main.rgb);
    let bump = unpackNormal(textureSample(normals, normalSampler, transform(v.uv, item.normalST)));
    let facing = unit(v.normal) * select(-bump.z, bump.z, front);
    let n = unit(v.tangent * bump.x + v.bitangent * bump.y + facing);
    let eye = unit(view.eyeWidth.xyz - v.world);
    let light = view.direction.xyz;
    let nl = dot(n, light);
    let nh = select(0.0, max(0.0, dot(n, unit(light + eye))), dot(light, light) > 0.0);
    let diffuse = textureSample(ramp, rampSampler, transform(vec2f(nl), view.rampST)).r;
    let other = textureSample(alternate, alternateSampler, transform(vec2f(nh), item.alternateST)).r;
    let specular = highlight(v, eye, nh, color.detail.r);

    // In a single-sample target the forward pass converts its remapped
    // alpha to coverage. The shell and shadow caster use only the cutout.
    let alpha = 2.0 * saturate(2.0 * main.a) - 1.0;
    if alpha < 0.5 { discard; }
    var band = mix(diffuse, other, color.alternate);
    if item.shadow.w != 0.0 {
        let pixel = min(vec2u(v.clip.xy), textureDimensions(screenShadow) - 1u);
        band *= textureLoad(screenShadow, pixel, 0).r;
    }
    let base = color.base * mix(color.shade, vec3f(1.0), band);
    let edge = pow(saturate(1.0 - dot(n, eye)), 1.0 + 9.0 * item.shine.w);
    let strength = saturate(2.5 * edge - 0.5) * item.rim.w * (1.0 - 10.0 * color.detail.b);
    let rim = clamp(item.rim.rgb * strength * (1.0 - color.detail.g), vec3f(0.0), vec3f(0.5));
    let extent = 1.0 - 1.2 * item.response.x * color.detail.g;
    let gain = view.gain.rgb * mix(color.shade, vec3f(1.0), extent);
    let lit = (base + specular + rim) * gain * select(0.66, 1.0, front);
    return vec4f(mix(lit, color.ink, color.stroke), alpha);
}
