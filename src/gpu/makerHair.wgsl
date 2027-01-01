override bangs: bool = false;

struct View {
    clip: mat4x4f,
    direction: vec4f,
    gain: vec4f,
    rampST: vec4f,
    eyeWidth: vec4f,
    rim: vec4f,
    lineGain: vec4f,
}

struct Hair {
    first: vec4f,
    second: vec4f,
    third: vec4f,
    shadow: vec4f,
    line: vec4f,
    response: vec4f, // gloss height, rim power, rim intensity, shadow extension
    mainST: vec4f,
    maskST: vec4f,
    colorST: vec4f,
    detailST: vec4f,
    glossST: vec4f,
    normalST: vec4f,
    viewST: vec4f,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(2) var rampSampler: sampler;
@group(0) @binding(3) var ramp: texture_2d<f32>;

@group(1) @binding(0) var<uniform> hair: Hair;
@group(1) @binding(1) var mainSampler: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var maskSampler: sampler;
@group(1) @binding(4) var mask: texture_2d<f32>;
@group(1) @binding(5) var colorSampler: sampler;
@group(1) @binding(6) var colors: texture_2d<f32>;
@group(1) @binding(7) var detailSampler: sampler;
@group(1) @binding(8) var detail: texture_2d<f32>;
@group(1) @binding(9) var glossSampler: sampler;
@group(1) @binding(10) var gloss: texture_2d<f32>;
@group(1) @binding(11) var normalSampler: sampler;
@group(1) @binding(12) var normals: texture_2d<f32>;
@group(1) @binding(13) var viewSampler: sampler;
@group(1) @binding(14) var viewRamp: texture_2d<f32>;
@group(2) @binding(0) var screenShadow: texture_2d<f32>;

fn transform(uv: vec2f, st: vec4f) -> vec2f {
    return uv * st.xy + st.zw;
}

struct Vertex {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) uv2: vec2f,
    @location(2) world: vec3f,
    @location(3) normal: vec3f,
    @location(4) tangent: vec3f,
    @location(5) bitangent: vec3f,
}

@vertex
fn project(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
           @location(3) t: vec4f, @location(5) uv2: vec2f) -> Vertex {
    let crossAxis = cross(n, t.xyz) * t.w;
    var b = vec3f(0.0);
    if dot(crossAxis, crossAxis) > 0.0 { b = normalize(crossAxis); }
    return Vertex(view.clip * vec4f(p, 1.0), uv, uv2, p, n, t.xyz, b);
}

fn coverageAt(uv: vec2f, alpha: f32) -> f32 {
    return textureSample(mask, maskSampler, transform(uv, hair.maskST)).r * alpha;
}

fn dyed(uv: vec2f) -> vec4f {
    let main = textureSample(albedo, mainSampler, transform(uv, hair.mainST));
    let alpha = coverageAt(uv, main.a);
    let weights = textureSample(colors, colorSampler, transform(uv, hair.colorST)).rgb;
    var tint = mix(vec3f(1.0), hair.first.rgb, weights.r);
    tint = mix(tint, hair.second.rgb, weights.g);
    tint = mix(tint, hair.third.rgb, weights.b);
    return vec4f(main.rgb * tint, alpha);
}

struct Shell {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
}

struct LightProjection {
    clip: mat4x4f,
    bias: f32,
    nearClamp: f32,
}

@group(0) @binding(1) var<uniform> light: LightProjection;

// The caster uses the original surface, including the back faces. Apply
// the homogeneous depth bias before clamping to the light's near plane.
@vertex
fn projectCaster(@location(0) p: vec3f, @location(2) uv: vec2f) -> Shell {
    var clip = light.clip * vec4f(p, 1.0);
    let z = clip.z + saturate(light.bias / clip.w);
    clip.z = mix(z, max(z, 0.0), light.nearClamp);
    return Shell(clip, uv);
}

@fragment
fn cutout(input: Shell) {
    let main = textureSample(albedo, mainSampler, transform(input.uv, hair.mainST));
    if coverageAt(input.uv, main.a) < 0.5 { discard; }
}

@vertex
fn expand(@location(0) p: vec3f, @location(2) uv: vec2f, @location(4) outward: vec3f) -> Shell {
    let main = textureSampleLevel(albedo, mainSampler, transform(uv, hair.mainST), 0.0);
    let coverage = textureSampleLevel(mask, maskSampler, transform(uv, hair.maskST), 0.0);
    let strands = textureSampleLevel(detail, detailSampler, transform(uv, hair.detailST), 0.0);
    let width = view.eyeWidth.w * 0.005 * (0.3 + 0.1 * distance(p, view.eyeWidth.xyz));
    let offset = width * main.a * coverage.r * (1.0 - strands.b);
    return Shell(view.clip * vec4f(p + offset * outward, 1.0), uv);
}

@fragment
fn outline(input: Shell) -> @location(0) vec4f {
    let color = dyed(input.uv);
    if color.a < 0.5 { discard; }
    let ink = hair.line.rgb;
    let dark = 2.0 * color.rgb * ink;
    let light = 1.0 - 2.0 * (1.0 - color.rgb) * (1.0 - ink);
    let line = saturate(select(dark, light, ink > vec3f(0.5)));
    return vec4f(line * view.lineGain.rgb, 0.0);
}

@fragment
fn forward(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let color = dyed(v.uv);
    let strands = textureSample(detail, detailSampler, transform(v.uv, hair.detailST));
    let bump = textureSample(normals, normalSampler, transform(v.uv, hair.normalST));
    // The built-in bump fallback samples byte 127 in both channels.
    // Rounding it to 0.5 moves the transition on the scene ramp.
    let packed = select(vec2f(127.0 / 255.0), bump.ag, hair.shadow.w != 0.0);
    let xy = 2.0 * packed - 1.0;
    let z = sqrt(1.0 - saturate(dot(xy, xy)));
    let facing = normalize(v.normal) * select(-z, z, front);
    let n = normalize(facing + xy.x * v.tangent + xy.y * v.bitangent);
    let towardEye = normalize(view.eyeWidth.xyz - v.world);
    let nv = dot(n, towardEye);
    let nl = dot(n, view.direction.xyz);
    let lightBand = textureSample(ramp, rampSampler, transform(vec2f(nl), view.rampST)).r;
    let eyeBand = textureSample(viewRamp, viewSampler, transform(vec2f(nv), hair.viewST)).r;
    var diffuse = saturate(min(lightBand, eyeBand));
    if !bangs && hair.line.w != 0.0 {
        let pixel = min(vec2u(v.clip.xy), textureDimensions(screenShadow) - 1u);
        diffuse *= textureLoad(screenShadow, pixel, 0).r;
    }

    // The second UV set follows the strand direction. The offset between
    // the two gloss taps is in mesh UVs, before the material transform.
    let u = select(v.uv2.x + 0.005 * nl, v.uv2.x + 0.02 * nl + 0.99, bangs);
    let h = v.uv2.y + (hair.response.x - 1.0) * dot(v.bitangent, towardEye);
    let shine = textureSample(gloss, glossSampler, transform(vec2f(u, h), hair.glossST)).r;
    let edge = textureSample(gloss, glossSampler, transform(vec2f(u, h + 0.008), hair.glossST)).r;
    if color.a < 0.5 { discard; }

    let shade = hair.shadow.rgb;
    let visible = 1.0 - strands.g;
    let base = color.rgb * mix(vec3f(1.0), shade, 0.5 * (edge - shine));
    let body = base * mix(shade, vec3f(1.0), diffuse * visible);
    let specular = shine * (0.5 + 0.5 * lightBand);
    let falloff = pow(saturate(1.0 - nv), 1.0 + 9.0 * hair.response.y);
    let rim = min(vec3f(0.5), view.rim.rgb * saturate(5.0 * falloff - 1.5));
    let surface = saturate(body + specular + rim * (visible * (1.0 - strands.b) * hair.response.z));
    let extent = max(max(diffuse, visible), 1.0 - hair.response.w);
    let rgb = surface * mix(shade, vec3f(1.0), extent) * select(0.66, 1.0, front);
    return vec4f(rgb * view.gain.rgb, color.a);
}
