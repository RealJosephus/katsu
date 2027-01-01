struct Glass {
    first: vec4f,
    fourth: vec4f,
    shadow: vec4f,
    controls: vec4f, // color inversion, color sort, rim exponent
    ambientShadow: vec4f,
    ambientLight: vec4f,
    mainST: vec4f,
    rampST: vec4f,
    normalST: vec4f,
}

@group(1) @binding(0) var<uniform> glass: Glass;
@group(1) @binding(1) var mainSampler: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var glassSampler: sampler;
@group(1) @binding(4) var glassRamp: texture_2d<f32>;
@group(1) @binding(5) var normalSampler: sampler;
@group(1) @binding(6) var normals: texture_2d<f32>;

@fragment
fn forward(v: Vertex) -> @location(0) vec4f {
    let main = textureSample(albedo, mainSampler, transform(v.uv, glass.mainST));
    let bump = unpackNormal(textureSample(normals, normalSampler, transform(v.uv, glass.normalST)));
    let n = unit(v.tangent * bump.x + v.bitangent * bump.y + unit(v.normal) * bump.z);
    let eye = unit(view.eyeWidth.xyz - v.world);
    let light = view.direction.xyz;
    let halfVector = unit(light + eye);
    let nl = dot(n, light);

    // Both ramp coordinates use the same projected reflection. The scalar
    // is broadcast to all three normal components before the second dot.
    let reflected = abs(dot(reflect(-eye, n), halfVector));
    let coordinate = 0.5 * dot(vec3f(reflected), n) + 0.5;
    let uv = transform(vec2f(coordinate), glass.rampST);
    let rampColor = textureSample(glassRamp, glassSampler, uv).rgb;
    let grazing = 1.0 - saturate(dot(n, eye));
    let rim = saturate(2.0 * pow(grazing, glass.controls.z) - 1.0);
    let sheen = saturate(3.999999 * abs(dot(n, halfVector)) - 3.799999);

    let ambient = glass.ambientShadow;
    let baseShadow = shadowOverlay(vec3f(ambient.a), ambient.rgb);
    let shade = mix(shadowOverlay(glass.shadow.rgb, baseShadow), vec3f(1.0), abs(nl));
    let difference = (1.0 - glass.controls.y) * (glass.first.rgb - glass.fourth.rgb);
    let pigment = glass.fourth.rgb + glass.controls.x * difference;
    let gloss = glass.fourth.rgb + (1.0 - glass.controls.x) * difference;
    let base = main.rgb * pigment * shade;
    let reflection = (rampColor + rim + sheen) * gloss + rim * ambient.rgb;
    let lit = saturate(base + (base + reflection) * view.gain.rgb * glass.fourth.a);
    let irradiance = glass.ambientLight.rgb + max(0.0, nl) * view.direct.rgb;
    let alpha = main.a * glass.fourth.a;
    // Excluding the directional light produces black with the original
    // opacity. Even fully transparent fragments still write camera depth.
    let rgb = select(vec3f(0.0), lit * irradiance, dot(light, light) > 0.0);
    return vec4f(rgb * alpha, alpha);
}
