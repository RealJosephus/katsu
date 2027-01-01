struct Garment {
    shadow: vec4f, // shadow tint, receive shadows
    specular: vec4f,
    shine: vec4f, // height, power, secondary power, direct highlight
    response: vec4f, // shadow extension, alternate extension, detail to ink, detail to ramp
    rim: vec4f, // exponent control, intensity, unused, face liquid
    tiling: vec4f,
    amounts: vec4f,
    detailST: vec4f,
    normalST: vec4f,
    lineST: vec4f,
    alternateST: vec4f,
    wetST: vec4f,
    bumpST: vec4f,
    regionST: vec4f,
}

@group(2) @binding(0) var screenShadow: texture_2d<f32>;
@group(3) @binding(0) var<uniform> cloth: Garment;
@group(3) @binding(1) var detailSampler: sampler;
@group(3) @binding(2) var detail: texture_2d<f32>;
@group(3) @binding(3) var normalSampler: sampler;
@group(3) @binding(4) var normals: texture_2d<f32>;
@group(3) @binding(5) var lineSampler: sampler;
@group(3) @binding(6) var lines: texture_2d<f32>;
@group(3) @binding(7) var alternateSampler: sampler;
@group(3) @binding(8) var alternate: texture_2d<f32>;
@group(3) @binding(9) var wetSampler: sampler;
@group(3) @binding(10) var wetMap: texture_2d<f32>;
@group(3) @binding(11) var bumpSampler: sampler;
@group(3) @binding(12) var wetNormals: texture_2d<f32>;
@group(3) @binding(13) var regionSampler: sampler;
@group(3) @binding(14) var regions: texture_2d<f32>;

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
    let mask = textureSampleLevel(detail, detailSampler, transform(uv, cloth.detailST), 0.0).b;
    let width = view.eyeWidth.w * 0.005 * (0.3 + 0.1 * distance(p, view.eyeWidth.xyz));
    let position = p + outward * (width * (1.0 - mask));
    return Shell(view.clip * vec4f(position, 1.0), uv);
}

struct Paint {
    main: vec4f,
    mask: vec4f,
    line: vec3f,
    alternate: f32,
    shade: vec3f,
    ink: vec3f,
}

fn paint(uv: vec2f) -> Paint {
    let main = textureSample(albedo, filtering, transform(uv, surface.scaleOffset));
    let mask = textureSample(detail, detailSampler, transform(uv, cloth.detailST));
    let line = textureSample(lines, lineSampler, transform(uv, cloth.lineST)).rgb;
    let other = mix(line.r, mask.r, cloth.response.w);
    let pigment = shadowTint(hueSaturation(main.rgb * cloth.shadow.rgb), 0.5);
    let shade = saturate(pigment * (1.0 - min(other, cloth.response.y)));
    let ink = lineColor(0.5 * main.rgb * shade) * view.lineGain.rgb;
    return Paint(main, mask, line, other, shade, ink);
}

@fragment
fn outline(v: Shell) -> @location(0) vec4f {
    let color = paint(v.uv);
    if surfaceCoverage(v.uv, color.main.a, false) < 0.5 { discard; }
    return vec4f(color.ink, 0.0);
}

fn wetness(uv: vec2f, tiled: vec2f) -> f32 {
    let m = textureSample(regions, regionSampler, transform(uv, cloth.regionST)).rgb;
    let w = textureSample(wetMap, wetSampler, transform(tiled, cloth.wetST)).rg;
    // The red layer continues scaling above one on clothing.
    let strength = max(cloth.amounts * w.r, saturate(cloth.amounts - 1.0) * w.g);
    let face = max(cloth.rim.w * w.r, saturate(cloth.rim.w - 1.0) * w.g);
    return regionWeight(m, strength, face);
}

fn highlights(color: Paint, red: f32, band: f32, nh: f32) -> vec3f {
    let power = cloth.shine.y;
    let peak = min(red * red, 1.0);
    let brightness = dot(cloth.specular.rgb, vec3f(0.30, 0.59, 0.11));
    let amount = min(min(band, brightness), min(saturate(red - peak), power));
    let shift = 1.0 + amount * (2.0 * color.shade - 2.0);
    let strength = min(peak, min(max(color.mask.a, cloth.shine.z), max(1.0 - color.mask.a, power)));
    var gloss = 0.0;
    if power > 0.0 {
        gloss = saturate(pow(nh, 256.0 * power) * power * cloth.specular.a);
    }
    let light = gloss * (1.0 - color.mask.r);
    let painted = color.main.rgb * shift + cloth.specular.rgb * (strength + light);
    let direct = color.main.rgb + cloth.specular.rgb * light;
    return saturate(mix(painted, direct, cloth.shine.w));
}

fn reflection(wet: f32, edge: f32, nl: f32, nh: f32) -> vec3f {
    let color = mix(vec3f(0.5, 0.397059, 0.242647), vec3f(0.8), wet);
    let gain = 1.0 + (nl - 0.5) * vec3f(0.15, 0.20, 0.30);
    return saturate(color * gain + pow(nh, 256.0) + saturate(2.0 * edge - 0.8));
}

@fragment
fn forward(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let color = paint(v.uv);
    let tiled = v.uv * cloth.tiling.zw + cloth.tiling.xy;
    let wet = wetness(v.uv, tiled);
    let base = unpackNormal(textureSample(normals, normalSampler, transform(v.uv, cloth.normalST)));
    let drops = unpackNormal(textureSample(wetNormals, bumpSampler, transform(tiled, cloth.bumpST)));
    let bump = mix(base, reorient(base, drops), wet);
    let facing = unit(v.normal) * select(-bump.z, bump.z, front);
    let n = unit(v.tangent * bump.x + v.bitangent * bump.y + facing);
    let eye = unit(view.eyeWidth.xyz - v.world);
    let light = view.direction.xyz;
    let nl = dot(n, light);
    let activeLight = dot(light, light) > 0.0;
    let halfDot = select(0.0, dot(n, unit(light + eye)), activeLight);
    let nh = max(0.0, halfDot);
    // When the light is absent the original samples the ramp origins
    // regardless of the offsets. Avoid normalizing a zero light vector.
    let diffuseUV = select(vec2f(0.0), transform(vec2f(nl), view.rampST), activeLight);
    let otherUV = select(vec2f(0.0), transform(vec2f(abs(halfDot)), cloth.alternateST), activeLight);
    let diffuse = textureSample(ramp, rampSampler, diffuseUV).r;
    let other = textureSample(alternate, alternateSampler, otherUV).r;
    let offset = vec2f(dot(v.tangent, eye), dot(v.bitangent, eye)) * (0.8 * (cloth.shine.x - 1.0));
    let red = textureSample(detail, detailSampler, transform(v.uv + offset, cloth.detailST)).r;
    if surfaceCoverage(v.uv, color.main.a, front) < 0.5 { discard; }

    var band = mix(diffuse, other, color.alternate);
    if cloth.shadow.w != 0.0 {
        let pixel = min(vec2u(v.clip.xy), textureDimensions(screenShadow) - 1u);
        band *= textureLoad(screenShadow, pixel, 0).r;
    }
    let extent = 1.0 - 1.2 * cloth.response.x * max(color.line.b, color.mask.g);
    band *= extent;
    let baseLight = highlights(color, red, band, nh) * mix(color.shade, vec3f(1.0), band);
    let edge = saturate(1.0 - dot(n, eye));
    let reflectionColor = select(vec3f(0.0), reflection(wet, edge, nl, nh), activeLight);
    let painted = mix(baseLight, reflectionColor, wet);
    let rim = pow(edge, 1.0 + 9.0 * cloth.rim.x) * (1.0 - color.mask.b / 0.36);
    let strength = clamp(rim, 0.0, 0.6) * cloth.rim.y * (1.0 - color.mask.g);
    let gain = view.gain.rgb * select(0.66, 1.0, front);
    let lit = saturate(painted + cloth.specular.rgb * strength) * gain;
    let line = mix(color.line.g, color.mask.b, cloth.response.z);
    var blend = 1.0;
    if line > 0.0 { blend = pow(max(0.0, 0.9 - 0.89 * view.eyeWidth.w), line); }
    return vec4f(mix(color.ink, lit * mix(color.shade, vec3f(1.0), extent), blend), 1.0);
}
