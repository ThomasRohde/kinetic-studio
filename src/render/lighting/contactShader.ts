// Reconstruct view-space positions from a nearest-filtered RGBA8 field. The
// lower two bytes encode signed log distance relative to the stage centre.
// A 16-bit, 24-stop interval bounds relative quantisation at about 0.013%.
// Discard outliers rather than interpreting them as nearby surfaces.
export const geometryVertex = `
  #include <clipping_planes_pars_vertex>
    #include <morphtarget_pars_vertex>
    #include <skinning_pars_vertex>
  varying vec3 vSurfaceNormal;
  varying float vDistance;
  void main() {
    #include <morphinstance_vertex>
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <morphnormal_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    #include <clipping_planes_vertex>
    vSurfaceNormal = normalize(transformedNormal);
    vDistance = -mvPosition.z;
  }
`
export const geometryFragment = `
  #include <clipping_planes_pars_fragment>
  varying vec3 vSurfaceNormal;
  varying float vDistance;
  uniform float referenceDepth;
  void main() {
    #include <clipping_planes_fragment>
    float logDistance = 0.5 + log2(vDistance / referenceDepth) / 24.0;
    if(logDistance < .005 || logDistance >= 1.) discard;
    float code = floor(logDistance * 65535. + .5);
    vec3 n = normalize(vSurfaceNormal);
    if(!gl_FrontFacing) n = -n;
    n /= max(.0001, dot(abs(n), vec3(1.)));
    vec2 oct = n.z >= 0. ? n.xy : (1.-abs(n.yx))*mix(vec2(-1.), vec2(1.), step(0., n.xy));
    gl_FragColor = vec4(oct * .5 + .5, vec2(floor(code / 256.), mod(code, 256.)) / 255.);
  }
`

const depth = `
  float contactCode(vec2 bytes) {
    return dot(bytes, vec2(256., 1.) * (255. / 65535.));
  }
`

export const traceVertex = `
  void main() {
    gl_Position = vec4(position.xy, 0., 1.);
  }
`

export const traceFragment =
  depth +
  `
  uniform sampler2D surfaces;
  uniform float referenceDepth;
  uniform vec2 fieldSize;
  uniform vec4 lens;
  uniform bool perspective;
  uniform float radius;
  uniform vec3 light;
  uniform bool traceKey;
  uniform bool traceSky;
  uniform int contactCount;
  uniform vec4 soleCenters[MAX_CONTACTS];
  uniform vec3 viewUp;
  // Measure distance in the receiver tangent plane. A foot that lifts or
  // passes behind the subject cannot imprint the background or its own toes.
  float soleLoss(vec3 point, vec3 n){
    if(contactCount==0 || dot(n,viewUp)<.52) return 0.;
    float loss = 0.;
    for(int i=0;i<MAX_CONTACTS;++i) {
      if(i>=contactCount)break;
      vec4 sphere=soleCenters[i];
      vec3 delta=sphere.xyz-point;
      float rr=sphere.w*sphere.w;
      float d2=dot(delta,delta);
      if(d2>=rr*4.)continue;
      float h=dot(n,delta)/sphere.w;
      float planar=max(0.,d2/rr-h*h);
      float clear=smoothstep(-.19,-.02,h)*(1.-smoothstep(.0,1.34,h));
      loss=max(loss,clear*exp2(-2.2*planar)*(1.-smoothstep(2.4,4.,planar)));
    }
    return loss*.89;
  }

  vec3 unpackOct(vec2 rg) {
    vec2 p = rg * 2. - 1.;
    vec3 n = vec3(p, 1. - abs(p.x) - abs(p.y));
    n.xy -= mix(vec2(-1.), vec2(1.), step(0., n.xy)) * max(0., -n.z);
    return normalize(n);
  }
  float distanceAt(vec4 g) {
    return referenceDepth * exp2((contactCode(g.ba) - .5) * 24.);
  }
  vec3 pointAt(vec2 uv, float d) {
    vec2 plane = (uv * 2. - 1. + lens.zw) * lens.xy;
    return vec3(plane * (perspective ? d : 1.), -d);
  }
  vec2 projectPoint(vec3 p) {
    return .5 + .5 * (p.xy / (lens.xy * (perspective ? -p.z : 1.)) - lens.zw);
  }
  bool outside(vec2 uv) { return any(greaterThanEqual(abs(uv - .5), vec2(.5))); }

  // At each azimuth keep the largest horizon above the tangent plane.
  // The range test excludes detached foreground silhouettes and the bias
  // removes flat-surface self-shadowing. There is no frame-dependent seed.
  float skyLoss(vec2 pixel, vec3 point, vec3 n, float span, float pitch, float jitter) {
    float sum = 0.;
    float first = jitter * (6.2831853 / float(DIRECTIONS));
    vec2 dir = vec2(cos(first), sin(first));
    float angle = 6.2831853 / float(DIRECTIONS);
    mat2 turn = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
    for(int k=0; k<DIRECTIONS; ++k) {
      float peak = 0.;
      float phase = fract(jitter + float(k) * .618034);
      for(int j=0; j<STEPS; ++j) {
        float t = (float(j) + .38 + .62 * phase) / float(STEPS);
        float offset = 1. + t*t * max(0., span / pitch - 1.);
        vec2 uv = (floor(pixel + dir * offset) + .5) / fieldSize;
        if(outside(uv)) break;
        vec4 tap = texture2D(surfaces, uv);
        if(tap.b == 0.) continue;
        vec3 delta = pointAt(uv, distanceAt(tap)) - point;
        float len = length(delta);
        float facing = max(0., (dot(n, delta) - .25 * pitch) / max(pitch * .25, len) - .025);
        float range = max(0., 1. - len*len / (span*span));
        peak = max(peak, facing * range);
      }
      sum += peak;
      dir = turn * dir;
    }
    return clamp(sum * (1.85 / float(DIRECTIONS)) - .008, 0., .86);
  }

  // A short ray toward the key catches gaps smaller than a shadow-map
  // texel. Reject distant crossings and taper at both ends of the ray.
  float blocked(vec3 point, vec3 n, float span, float pitch, float jitter) {
    float facing = dot(light, n);
    if(facing <= .035) return 0.;
    vec3 start = point + n * pitch * .85;
    float bias = pitch * (.55 + .55 * (1. - facing));
    float peak = 0.;
    for(int i=0; i<RAY_STEPS; ++i) {
      float t = (float(i) + .4 + .6 * jitter) / float(RAY_STEPS);
      vec3 p = start + light * (span * t);
      if(p.z >= 0.) break;
      vec2 uv = projectPoint(p);
      if(outside(uv)) break;
      vec4 tap = texture2D(surfaces, uv);
      if(tap.b == 0.) continue;
      float gap = -p.z - distanceAt(tap);
      float depthHit = smoothstep(bias, 2.2 * bias, gap)
        * (1. - smoothstep(.16 * span, .6 * span, gap));
      peak = max(peak, depthHit * (1. - smoothstep(.35, 1., t)));
    }
    return peak * smoothstep(.035, .28, facing);
  }

  void main() {
    vec2 pixel = gl_FragCoord.xy;
    vec2 uv = pixel / fieldSize;
    vec4 g = texture2D(surfaces, uv);
    if(g.b == 0.) { gl_FragColor = vec4(0.); return; }
    float d = distanceAt(g);
    vec3 point = pointAt(uv, d);
    float pitch = 2. * lens.y * (perspective ? d : 1.) / fieldSize.y;
    float span = min(radius, min(fieldSize.x,fieldSize.y) * pitch * .12);
    if(span <= pitch) { gl_FragColor = vec4(0., 0., g.ba); return; }
    vec3 n = unpackOct(g.rg);
    float jitter = fract(52.982 * fract(dot(pixel, vec2(.06711056, .00583715))));
    float sky = traceSky ? skyLoss(pixel, point, n, span, pitch, jitter) : 0.;
    if(contactCount>0)sky = 1.-(1.-sky)*(1.-soleLoss(point,n));
    float key = traceKey ? blocked(point, n, span, pitch, jitter) : 0.;
    gl_FragColor = vec4(sky, key, g.ba);
  }
`

// A single PBR sampler. Denoise and upsample together using the receiver's
// expected local depth plane. Out-of-plane taps never darken a foreground edge.
export const resolveFragment =
  depth +
  `
  varying vec4 vFieldClip;
  uniform sampler2D uContactField;
  uniform vec4 uField;
  uniform vec4 uReceiver;
  vec2 surfaceContact(float d) {
    if(uField.x == 0.) return vec2(0.);
    vec2 pixel = (.5 + .5*vFieldClip.xy / vFieldClip.w) * uField.xy;
    vec2 base = floor(pixel) + .5;
    float z = .5 + log2(d / uReceiver.x) / 24.;
    vec2 slope = vec2(dFdx(z), dFdy(z)) * uReceiver.zw;
    float sigma = max(2. / 65535., uReceiver.y * (isOrthographic ? 1. / d : 1.));
    vec2 result = vec2(0.);
    float sum = 0.;
    for(int y=-1; y<=1; ++y) {
      for(int x=-1; x<=1; ++x) {
        vec2 tap = base + vec2(float(x), float(y));
        vec2 offset = tap - pixel;
        vec4 encoded = texture2D(uContactField, tap / uField.xy);
        float diff = abs(contactCode(encoded.ba) - (z + dot(slope, offset)));
        float weight = max(0., 1. - diff / sigma) * exp2(-1.28 * dot(offset, offset));
        result += weight * encoded.rg;
        sum += weight;
      }
    }
    return uField.zw * result / max(.42, sum);
  }
`
