override width: u32 = 64u;

@group(0) @binding(0) var<storage, read> world: array<mat4x4f>;
@group(0) @binding(1) var<storage, read> inverseBind: array<mat4x4f>;
@group(0) @binding(2) var<storage, read_write> matrices: array<mat4x4f>;

@compute @workgroup_size(width)
fn compose(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < arrayLength(&matrices)) {
    matrices[id.x] = world[id.x] * inverseBind[id.x];
  }
}

struct Vertex {
  position: vec4f,
  normal: vec4f,
}

@group(0) @binding(3) var<storage, read> palette: array<mat4x4f>;
// Each vertex has four words of four lanes. SDEF batches append three
// additional vectors per vertex, keeping the compute stage at four bindings.
@group(0) @binding(4) var<storage, read> source: array<vec4u>;
@group(0) @binding(5) var<storage, read> morph: array<Vertex>;
@group(0) @binding(6) var<storage, read_write> stream: array<Vertex>;

struct Placement {
  matrix: mat4x4f,
  normal: mat3x3f,
}
@group(0) @binding(7) var<uniform> placement: Placement;

// Apply the inverse transpose of the blended linear map. Normalization
// cancels the determinant magnitude, but reflections require its sign.
fn surfaceNormal(m: mat4x4f, n: vec3f) -> vec3f {
  let x = m[0].xyz;
  let y = m[1].xyz;
  let z = m[2].xyz;
  let cofactor = mat3x3f(cross(y, z), cross(z, x), cross(x, y));
  let determinant = dot(x, cofactor[0]);
  var direction = cofactor * n;
  if (determinant < 0.0) {
    direction = -direction;
  }
  // A collapsed plane or a source with no normal has no unique direction.
  if (dot(direction, direction) == 0.0) {
    return vec3f(0.0);
  }
  return normalize(direction);
}

// Extract a unit xyzw quaternion from a rigid transform. Pick a stable
// diagonal at half turns, where dividing by the scalar component would fail.
fn rotation(m: mat4x4f) -> vec4f {
  let x = m[0].xyz;
  let y = m[1].xyz;
  let z = m[2].xyz;
  let trace = x.x + y.y + z.z;
  if (trace > 0.0) {
    return normalize(vec4f(y.z-z.y, z.x-x.z, x.y-y.x, 1.0+trace));
  }
  if (x.x > y.y && x.x > z.z) {
    return normalize(vec4f(1.0+x.x-y.y-z.z, x.y+y.x, x.z+z.x, y.z-z.y));
  }
  if (y.y > z.z) {
    return normalize(vec4f(x.y+y.x, 1.0+y.y-x.x-z.z, y.z+z.y, z.x-x.z));
  }
  return normalize(vec4f(x.z+z.x, y.z+z.y, 1.0+z.z-x.x-y.y, x.y-y.x));
}

fn rotate(q: vec4f, p: vec3f) -> vec3f {
  return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
}

// Some adapters lose more than 1e-5 on the native sine and cosine path.
// Reduce to [-pi/4, pi/4] before evaluating the two Taylor polynomials.
fn circle(angle: f32) -> vec2f {
  let quadrant = round(angle * 0.6366197723675814);
  let x = angle - quadrant * 1.5707963267948966;
  let y = x*x;
  let s = x*(1.0 + y*(-1.0/6.0 + y*(1.0/120.0 + y*(-1.0/5040.0 + y/362880.0))));
  let c = 1.0 + y*(-0.5 + y*(1.0/24.0 + y*(-1.0/720.0 + y*(1.0/40320.0 - y/3628800.0))));
  switch (i32(quadrant) & 3) {
    case 1: { return vec2f(-s,c); }
    case 2: { return vec2f(-c,-s); }
    case 3: { return vec2f(s,-c); }
    default: { return vec2f(c,s); }
  }
}

fn spherical(a: vec4f, b: vec4f, t: f32) -> vec4f {
  let end = select(b, -b, dot(a, b) < 0.0);
  let cosine = clamp(dot(a, end), 0.0, 1.0);
  let planar = end - cosine * a;
  let sine = length(planar);
  if (sine < 1e-6) {
    return normalize(mix(a, end, t));
  }
  // Refine atan2 with sin(trueAngle - estimate). The initial precision varies
  // across adapters and the angular error is amplified by the pivot radius.
  let estimate = atan2(sine, cosine);
  let axis = circle(estimate);
  let residual = sine*axis.x - cosine*axis.y;
  let phase = circle((estimate + residual) * t);
  return normalize(phase.x*a + (phase.y/sine)*planar);
}

fn rigidVertex(p: vec3f, n: vec3f, q: vec4f) -> Vertex {
  var direction = vec3f(0.0);
  if (dot(n,n) > 0.0) {
    direction = rotate(q, normalize(n));
  }
  return Vertex(vec4f(p,1.0), vec4f(direction,0.0));
}

fn sdef(i: u32, p: vec3f, n: vec3f, j: vec4u, w: vec4f) -> Vertex {
  let base = 4u*arrayLength(&stream) + 3u*i;
  let center = bitcast<vec4f>(source[base]).xyz;
  let r0 = bitcast<vec4f>(source[base+1u]).xyz;
  let r1 = bitcast<vec4f>(source[base+2u]).xyz;
  let rw = w.x*r0 + w.y*r1;
  let a = palette[j.x];
  let b = palette[j.y];
  let pivot = w.x*(a*vec4f(center+0.5*(r0-rw),1.0)).xyz
            + w.y*(b*vec4f(center+0.5*(r1-rw),1.0)).xyz;
  let q = spherical(rotation(a), rotation(b), w.y);
  return rigidVertex(pivot + rotate(q,p-center), n, q);
}

fn qdef(p: vec3f, n: vec3f, j: vec4u, w: vec4f) -> Vertex {
  var reference = vec4f(0.0);
  var real = vec4f(0.0);
  var dual = vec4f(0.0);
  for (var k = 0u; k < 4u; k++) {
    if (w[k] == 0.0) { continue; }
    let m = palette[j[k]];
    let q = rotation(m);
    if (dot(reference, reference) == 0.0) { reference = q; }
    let weight = select(w[k], -w[k], dot(reference,q) < 0.0);
    let t = m[3].xyz;
    real += weight*q;
    // Keep twice the dual component until translation extraction.
    dual += weight*vec4f(q.w*t + cross(t,q.xyz), -dot(t,q.xyz));
  }
  let inv = inverseSqrt(dot(real,real));
  let q = real*inv;
  let translation = inv*(q.w*dual.xyz - dual.w*q.xyz + cross(q.xyz,dual.xyz));
  return rigidVertex(rotate(q,p)+translation, n, q);
}

fn blend(j: vec4u, w: vec4f) -> mat4x4f {
  return w.x * palette[j.x] + w.y * palette[j.y]
       + w.z * palette[j.z] + w.w * palette[j.w];
}

fn direction(v: vec3f) -> vec3f {
  if (dot(v, v) == 0.0) { return vec3f(0.0); }
  return normalize(v);
}

// Keep the vertex stream contiguous and stay within the four-storage-buffer
// limit. Only meshes with authored tangents dispatch this additional kernel.
@compute @workgroup_size(width)
fn directions(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let count = arrayLength(&stream);
  if (i >= count) { return; }
  let base = i * 4u;
  let matrix = blend(source[base+2u], bitcast<vec4f>(source[base+3u]));
  let tangent = bitcast<vec4f>(source[4u*count + i]);
  let normal = bitcast<vec4f>(source[base+1u]).xyz + morph[i].normal.xyz;
  var t = matrix * vec4f(tangent.xyz, 0.0);
  var offset = matrix * vec4f(normal, 0.0);
  if (placement.matrix[3].w == 1.0) {
    t = placement.matrix * vec4f(t.xyz, 0.0);
    offset = placement.matrix * vec4f(offset.xyz, 0.0);
  }
  stream[i] = Vertex(vec4f(direction(t.xyz), tangent.w), vec4f(offset.xyz, 0.0));
}

fn skin(i: u32) -> Vertex {
  let base = 4u*i;
  let tag = source[base].w;
  let position = bitcast<vec4f>(source[base]).xyz + morph[i].position.xyz;
  let normal = bitcast<vec4f>(source[base+1u]).xyz + morph[i].normal.xyz;
  let j = source[base+2u];
  let w = bitcast<vec4f>(source[base+3u]);
  if (tag == 3u) {
    return sdef(i,position,normal,j,w);
  }
  if (tag == 4u) {
    return qdef(position,normal,j,w);
  }
  let matrix = blend(j, w);
  let p = matrix * vec4f(position, 1.0);
  var n = surfaceNormal(matrix, normal);
  if (source[base+1u].w != 0u) {
    n = direction((matrix * vec4f(normal, 0.0)).xyz);
  }
  return Vertex(vec4f(p.xyz, 1.0), vec4f(n, 0.0));
}

@compute @workgroup_size(width)
fn deform(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&stream)) {
    return;
  }
  var vertex = skin(i);
  // An unplaced stream uses the zero-initialized uniform. A valid affine
  // placement has a homogeneous bottom-right entry of one.
  if (placement.matrix[3].w == 1.0) {
    vertex.position = placement.matrix * vertex.position;
    let n = placement.normal * vertex.normal.xyz;
    if (dot(n,n) > 0.0) {
      vertex.normal = vec4f(normalize(n), 0.0);
    }
  }
  stream[i] = vertex;
}
