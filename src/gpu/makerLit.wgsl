fn transform(uv: vec2f, st: vec4f) -> vec2f {
    return uv * st.xy + st.zw;
}

fn unit(v: vec3f) -> vec3f {
    if dot(v, v) > 0.0 { return normalize(v); }
    return vec3f(0.0);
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

fn shadowOverlay(pigment: vec3f, shadow: vec3f) -> vec3f {
    let dark = 2.0 * pigment * shadow;
    let light = 1.0 - 2.0 * (1.0 - pigment) * (1.0 - shadow);
    return saturate(select(dark, light, pigment > vec3f(0.5)));
}

fn shadowTint(hs: vec2f, saturation: f32) -> vec3f {
    return shadowOverlay(0.9 * tint(hs.x, saturation * hs.y), view.shadow.rgb);
}

fn unpackNormal(sampled: vec4f) -> vec3f {
    let xy = sampled.ag * 2.0 - 1.0;
    return vec3f(xy, sqrt(1.0 - saturate(dot(xy, xy))));
}

fn lineColor(dyed: vec3f) -> vec3f {
    let dark = 2.0 * view.ink.a * dyed;
    let light = 1.0 - 2.0 * (1.0 - view.ink.a) * (1.0 - dyed);
    return saturate(select(dark, light, view.ink.a > 0.5));
}

// Reorient the second normal into the tangent frame of the first.
fn reorient(base: vec3f, bump: vec3f) -> vec3f {
    let t = base + vec3f(0.0, 0.0, 1.0);
    let u = bump * vec3f(-1.0, -1.0, 1.0);
    return t * dot(t, u) / t.z - u;
}

// The primary regions use exclusive weights. Overlaps RG and GB
// are separate zones with a lower threshold of 0.1. The two material
// families differ in how they scale the first layer above strength one.
fn regionWeight(m: vec3f, strength: vec4f, faceStrength: f32) -> f32 {
    let exclusive = m - max(m.gbr, m.brg);
    let overlap = (min(m.rg, m.gb) - 0.1) / 0.9;
    let body = min(vec4f(exclusive, overlap.x), strength);
    let face = min(overlap.y, faceStrength);
    return saturate(max(face, max(max(body.x, body.y), max(body.z, body.w))));
}
