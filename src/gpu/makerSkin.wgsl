struct Skin {
    first: vec4f,
    second: vec4f,
    third: vec4f,
    overlay: vec4f, // first size, resize, mask strength, gloss
    specular: vec4f,
    shine: vec4f, // height, skin power, nail power, direct highlight
    response: vec4f, // detail scale, shadow extension, line strength, receive shadows
    rim: vec4f, // exponent control, intensity, eye makeup, face liquid
    tiling: vec4f,
    amounts: vec4f,
    detailST: vec4f,
    normalST: vec4f,
    fineST: vec4f,
    faceST: vec4f,
    lineST: vec4f,
    firstST: vec4f,
    secondST: vec4f,
    thirdST: vec4f,
    wetST: vec4f,
    bumpST: vec4f,
    regionST: vec4f,
}

@group(2) @binding(0) var screenShadow: texture_2d<f32>;
@group(3) @binding(0) var<uniform> skin: Skin;
@group(3) @binding(1) var detailSampler: sampler;
@group(3) @binding(2) var detail: texture_2d<f32>;
@group(3) @binding(3) var normalSampler: sampler;
@group(3) @binding(4) var normals: texture_2d<f32>;
@group(3) @binding(5) var fineSampler: sampler;
@group(3) @binding(6) var fineNormals: texture_2d<f32>;
@group(3) @binding(7) var faceSampler: sampler;
@group(3) @binding(8) var faceMask: texture_2d<f32>;
@group(3) @binding(9) var lineSampler: sampler;
@group(3) @binding(10) var lines: texture_2d<f32>;
@group(3) @binding(11) var firstSampler: sampler;
@group(3) @binding(12) var firstMap: texture_2d<f32>;
@group(3) @binding(13) var secondSampler: sampler;
@group(3) @binding(14) var secondMap: texture_2d<f32>;
@group(3) @binding(15) var thirdSampler: sampler;
@group(3) @binding(16) var thirdMap: texture_2d<f32>;
@group(3) @binding(17) var wetSampler: sampler;
@group(3) @binding(18) var wetMap: texture_2d<f32>;
@group(3) @binding(19) var bumpSampler: sampler;
@group(3) @binding(20) var wetNormals: texture_2d<f32>;
@group(3) @binding(21) var regionSampler: sampler;
@group(3) @binding(22) var regions: texture_2d<f32>;

fn transform(uv: vec2f, st: vec4f) -> vec2f {
    return uv * st.xy + st.zw;
}

fn unit(v: vec3f) -> vec3f {
    if dot(v, v) > 0.0 { return normalize(v); }
    return vec3f(0.0);
}

struct Vertex {
    @builtin(position) @invariant clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) layers: vec4f,
    @location(2) makeup: vec2f,
    @location(3) weights: vec2f,
    @location(4) world: vec3f,
    @location(5) normal: vec3f,
    @location(6) tangent: vec3f,
    @location(7) bitangent: vec3f,
}

@vertex
fn project(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
           @location(3) t: vec4f, @location(5) layers: vec4f,
           @location(6) makeup: vec2f, @location(7) color: vec4f) -> Vertex {
    let b = unit(cross(n, t.xyz) * t.w);
    return Vertex(view.clip * vec4f(p, 1.0), uv, layers, makeup, color.rb, p, n, t.xyz, b);
}

@vertex
fn expand(@location(0) p: vec3f, @location(2) uv: vec2f, @location(4) outward: vec3f,
          @location(5) layers: vec4f, @location(6) makeup: vec2f,
          @location(7) color: vec4f) -> Vertex {
    let mask = textureSampleLevel(detail, detailSampler, transform(uv, skin.detailST), 0.0).b;
    let width = view.eyeWidth.w * 0.005 * (0.3 + 0.1 * distance(p, view.eyeWidth.xyz));
    let position = p + outward * (width * (1.0 - mask));
    return Vertex(view.clip * vec4f(position, 1.0), uv, layers, makeup, color.rb,
                  p, vec3f(0.0), vec3f(0.0), vec3f(0.0));
}

fn composite(v: Vertex) -> vec3f {
    let base = textureSample(albedo, filtering, transform(v.uv, surface.scaleOffset)).rgb;
    let q = v.layers.xy;
    let edge = saturate(distance(q, vec2f(0.5)) * (1.0 / 0.06) - 1.0);
    let resized = (q - 0.5) * (2.0 - 1.4 * skin.overlay.x) + 0.5;
    let uv = mix(q, resized, edge * skin.overlay.y) * v.weights.x;
    let first = textureSample(firstMap, firstSampler, transform(uv, skin.firstST));
    let tinted = first * skin.first;
    let highlight = first.r * (skin.first.rgb + 0.33 * first.g * skin.overlay.w);
    let pigment = mix(tinted.rgb, highlight, saturate(skin.overlay.z));
    let a = mix(base, pigment, tinted.a);
    let uv3 = transform(v.layers.zw * v.weights.y, skin.secondST);
    let second = textureSample(secondMap, secondSampler, uv3) * skin.second;
    let b = mix(a, second.rgb, second.a);
    let third = textureSample(thirdMap, thirdSampler, transform(v.makeup, skin.thirdST)) * skin.third;
    return mix(b, third.rgb, third.a * (1.0 - skin.rim.z * view.face.z));
}

fn hueSaturation(c: vec3f) -> vec2f {
    let high = max(c.r, max(c.g, c.b));
    let span = high - min(c.r, min(c.g, c.b));
    if span == 0.0 { return vec2f(0.0); }
    var sector = 4.0 + (c.r - c.g) / span;
    if high == c.g { sector = 2.0 + (c.b - c.r) / span; }
    if high == c.r { sector = (c.g - c.b) / span; }
    return vec2f(fract(sector / 6.0), span / high);
}

fn tint(hue: f32, saturation: f32) -> vec3f {
    let angle = fract(hue + vec3f(0.0, -1.0/3.0, 1.0/3.0));
    let rgb = saturate(abs(angle * 6.0 - 3.0) - 1.0);
    return mix(vec3f(1.0), rgb, saturation);
}

fn shadowTint(hs: vec2f) -> vec3f {
    let pigment = 0.9 * tint(hs.x, 0.66 * hs.y);
    let dark = 2.0 * pigment * view.shadow.rgb;
    let light = 1.0 - 2.0 * (1.0 - pigment) * (1.0 - view.shadow.rgb);
    return saturate(select(dark, light, pigment > vec3f(0.5)));
}

fn ink(color: vec3f, shade: vec3f, green: f32) -> vec3f {
    let dyed = color * view.ink.rgb * shade * (1.0 - 0.5 * green);
    let dark = 2.0 * view.ink.a * dyed;
    let light = 1.0 - 2.0 * (1.0 - view.ink.a) * (1.0 - dyed);
    return saturate(select(dark, light, view.ink.a > 0.5)) * view.lineGain.rgb;
}

@fragment
fn outline(v: Vertex) -> @location(0) vec4f {
    let opacity = skinCoverage(v.uv);
    let color = composite(v);
    let green = textureSample(detail, detailSampler, transform(v.uv, skin.detailST)).g;
    if opacity < 0.5 { discard; }
    return vec4f(ink(color, shadowTint(hueSaturation(color)), green), 0.0);
}

fn unpackNormal(sampled: vec4f) -> vec3f {
    let xy = sampled.ag * 2.0 - 1.0;
    return vec3f(xy, sqrt(1.0 - saturate(dot(xy, xy))));
}

// Reorient the second normal into the tangent frame of the first.
fn reorient(base: vec3f, bump: vec3f) -> vec3f {
    let t = base + vec3f(0.0, 0.0, 1.0);
    let u = bump * vec3f(-1.0, -1.0, 1.0);
    return t * dot(t, u) / t.z - u;
}

fn wetness(uv: vec2f, tiled: vec2f) -> f32 {
    let m = textureSample(regions, regionSampler, transform(uv, skin.regionST)).rgb;
    let w = textureSample(wetMap, wetSampler, transform(tiled, skin.wetST)).rg;
    // The primary regions use exclusive weights. Overlaps RG and GB
    // are separate zones with a lower threshold of 0.1.
    let exclusive = m - max(m.gbr, m.brg);
    let overlap = (min(m.rg, m.gb) - 0.1) / 0.9;
    let strength = max(saturate(skin.amounts) * w.r, saturate(skin.amounts - 1.0) * w.g);
    let body = min(vec4f(exclusive, overlap.x), strength);
    let face = min(overlap.y, max(saturate(skin.rim.w) * w.r, saturate(skin.rim.w - 1.0) * w.g));
    return saturate(max(face, max(max(body.x, body.y), max(body.z, body.w))));
}

fn normalAt(v: Vertex, front: bool, tiled: vec2f, wet: f32) -> vec3f {
    let base = unpackNormal(textureSample(normals, normalSampler, transform(v.uv, skin.normalST)));
    let fine = unpackNormal(textureSample(fineNormals, fineSampler, transform(v.uv, skin.fineST)));
    let drops = unpackNormal(textureSample(wetNormals, bumpSampler, transform(tiled, skin.bumpST)));
    let dry = mix(base, reorient(base, fine), skin.response.x);
    let n = mix(dry, reorient(dry, drops), wet);
    let facing = unit(v.normal) * select(-n.z, n.z, front);
    return unit(v.tangent * n.x + v.bitangent * n.y + facing);
}

fn highlights(base: vec3f, hue: f32, red: f32, alpha: f32, band: f32, nh: f32) -> vec3f {
    let peak = saturate(red * (5.0 / 3.0));
    let core = peak * peak * peak;
    let power = max(alpha * skin.shine.y, (1.0 - alpha) * skin.shine.z);
    let brightness = dot(skin.specular.rgb, vec3f(0.30, 0.59, 0.11));
    let amount = min(min(band, alpha), min(brightness, (peak - core) * power));
    let shift = mix(vec3f(1.0), 0.97 * tint(hue - 0.08, 0.4), amount);
    let painted = base * shift + skin.specular.rgb * core * power;
    var shine = 0.0;
    if skin.shine.y > 0.0 {
        shine = saturate(pow(nh, 256.0 * skin.shine.y) * skin.shine.y * skin.specular.a);
    }
    let direct = base + skin.specular.rgb * shine;
    return saturate(mix(painted, direct, skin.shine.w));
}

fn reflection(wet: f32, nv: f32, nl: f32, nh: f32, mask: vec4f) -> vec3f {
    let gloss = 0.5 * pow(nh, 256.0);
    let color = mix(vec3f(0.5, 0.397059, 0.242647), vec3f(0.85), wet);
    let gain = 1.0 + (nl - 0.5) * vec3f(0.15, 0.20, 0.30);
    let edge = 5.0 * pow(saturate(1.0 - nv), 1.0 + 9.0 * skin.rim.x) - 2.0;
    let rim = (1.0 - mask.g) * saturate(min(edge, 1.0 - 2.5 * mask.b));
    return color * gain + gloss + skin.rim.y * rim;
}

@fragment
fn forward(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let opacity = skinCoverage(v.uv);
    let base = composite(v);
    let mask = textureSample(detail, detailSampler, transform(v.uv, skin.detailST));
    let line = textureSample(lines, lineSampler, transform(v.uv, skin.lineST)).rgb;
    let face = textureSample(faceMask, faceSampler, transform(v.uv, skin.faceST)).gb * view.face.xy;
    let tiled = v.uv * skin.tiling.zw + skin.tiling.xy;
    let wet = wetness(v.uv, tiled);
    let n = normalAt(v, front, tiled, wet);
    let eye = unit(view.eyeWidth.xyz - v.world);
    let light = view.direction.xyz;
    let nl = max(0.0, dot(light, mix(n, eye, face.x)));
    let nh = max(0.0, dot(n, unit(light + eye)));
    let rampValue = textureSample(ramp, rampSampler, transform(vec2f(nl), view.rampST)).r;
    let offset = vec2f(dot(v.tangent, eye), dot(v.bitangent, eye)) * (0.8 * (skin.shine.x - 1.0));
    let red = textureSample(detail, detailSampler, transform(v.uv + offset, skin.detailST)).r;
    if opacity < 0.5 { discard; }

    var attenuation = 1.0;
    if skin.response.w != 0.0 {
        let pixel = min(vec2u(v.clip.xy), textureDimensions(screenShadow) - 1u);
        attenuation = saturate(2.0 * textureLoad(screenShadow, pixel, 0).r - 1.0);
    }
    let extent = 1.0 - 1.2 * skin.response.y * max(line.b * skin.response.x, mask.g);
    let band = rampValue * max(attenuation, face.y) * extent;
    let hs = hueSaturation(base);
    let shade = shadowTint(hs);
    let painted = highlights(base, hs.x, red, mask.a, band, nh);
    let dry = painted * mix(shade, vec3f(1.0), band);
    let drops = reflection(wet, dot(n, eye), nl, nh, mask);
    let lit = mix(dry, drops, wet) * view.gain.rgb * mix(shade, vec3f(1.0), extent);
    let width = max(0.0, 1.0 - 0.8 * view.eyeWidth.w);
    var stroke = 1.0;
    if line.g > 0.0 { stroke = pow(width, line.g); }
    let blend = mix(1.0, min(1.0 - 0.5 * line.r * skin.response.x, stroke), skin.response.z);
    return vec4f(mix(ink(base, shade, mask.g), lit, blend), 1.0);
}
