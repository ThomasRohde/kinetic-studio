/** Outboard is +Z. One multicolour solid definition for both the Sculta
 * reference and the METAMORPHOSIS suspension. No external assets. */
export const wheel = {
  kind: 'source',
  scene: true,
  source: `# METAMORPHOSIS   /   64 mm Kestrel wheel, outboard face +Z
carcass = revolve([(26,-10.7),(28,-10.5),(30.7,-8),(31.1,-6),(31.1,6),(30.7,8),(28,10.5),(26,10.7),(24,10.4)],segs=64)
  | cut(cyl(22.35,26,segs=64))
  | mat("carbon",color=(.092,.105,.128),metallic=.02,roughness=.72)
# Paired chevron lugs, interrupted by a continuous centre line
lugA = box(1.43,3.8,9.3) | bevel(all,.22) | rot(12,0,0) | move(31.285,0,4.95)
  | pattern_radial(36,r=0) | mat("tread",color=(.122,.13,.145),metallic=.025,roughness=.61)
lugB = lugA | mirror(z,false)
bead = pipe(27.5,26.8,.51,segs=64) | move(0,0,10.65)
  | mat("graphite",color=(.22,.24,.28),metallic=.17,roughness=.57)
brake = cyl(20.8,9,segs=56) | bevel(all,.5) | move(0,0,-1.7)
  | mat("rotor",color=(.21,.23,.27),metallic=.65,roughness=.45)
barrel = pipe(22.38,20.8,20.4,segs=64) | bevel(all,.31)
  | mat("forged",color=(.74,.77,.81),metallic=.92,roughness=.26)
ring = pipe(21.86,21.13,.37,segs=64) | move(0,0,10.34)
  | mat("copper",color=(.97,.45,.07),metallic=.43,roughness=.24)
vanes = extrude2d([(5,-1.7),(13,-1.9),(21,1.3),(20.2,6.6),(14,2.4),(6,.9)],z0=4.4,z1=8.9)
  | bevel(all,.32) | pattern_radial(7,r=0)
  | mat("satin",color=(.55,.59,.65),metallic=.88,roughness=.34)
tips = extrude2d([(9,-.85),(13,-1.15),(20,1.7),(19.65,3)],z0=8.91,z1=9.19)
  | pattern_radial(7,r=0)
  | mat("silver",color=(.88,.9,.95),metallic=.83,roughness=.24)
boss = cyl(7.7,6.8,segs=42) | bevel(all,.44) | move(0,0,6.2)
  | mat("hub",color=(.18,.21,.25),metallic=.7,roughness=.33)
studs = cyl(.72,.76,segs=6) | move(6,0,9.92) | pattern_radial(7,r=0)
  | mat("bolts",color=(.78,.8,.82),metallic=.86,roughness=.2)
cap = cyl(4.5,1.2,segs=7) | bevel(all,.26) | move(0,0,10.2)
  | mat("signal",color=(1,.46,.05),metallic=.38,roughness=.25)`,
} as const
