/* SPDX-License-Identifier: GPL-3.0-or-later
 * Kinetic Studio adapter for unmodified Sound Design Toolkit 83.0.0.
 * One isolated voice per module instance. Output is mono pickup velocity,
 * in 128-sample blocks at 48 kHz. Mixing and limiting live in the host.
 */
#include "SDTCommon.h"
#include "SDTControl.h"
#include "SDTInteractors.h"
#include "SDTOscillators.h"
#include "SDTResonators.h"
#include <math.h>

#define EX(name) __attribute__((export_name(#name)))
#define FRAMES 128
#define RATE 48000
#define MAX_MODES 16

static SDTResonator *surface, *striker;
static SDTInteractor *contact;
static SDTRolling *ball;
static SDTScraping *scrape;
static float samples[FRAMES];
static unsigned int elapsed, type, ready;
static double speed, distance, slow, fast, dc, last, excitation;
static double rough, slip, load, previousLoad;
extern unsigned int seed; /* SDT_whiteNoise's per-instance generator */

static double bound(double x, double low, double high) {
  return isfinite(x) ? fmin(high, fmax(low, x)) : low;
}

EX(output) float *output(void) { return samples; }

EX(drop) void drop(void) {
  ready = 0;
  if (contact) SDTImpact_free(contact);
  if (striker) SDTResonator_free(striker);
  if (surface) SDTResonator_free(surface);
  if (ball) SDTRolling_free(ball);
  if (scrape) SDTScraping_free(scrape);
  contact = 0;
  striker = surface = 0;
  ball = 0;
  scrape = 0;
}

EX(init) void init(int id, int modes, double velocity, double stiffness,
                   double damping, double mass, unsigned state) {
  drop();
  if ((id != 0 && id != 1) || modes < 1 || modes > MAX_MODES) return;
  SDT_setSampleRate(RATE);
  elapsed = 0;
  type = id;
  seed = state;
  distance = slow = fast = dc = last = excitation = slip = 0;
  rough = .5;
  previousLoad = load = 1;
  speed = bound(velocity, 0, 10);
  mass = bound(mass, .00005, 1);
  surface = SDTResonator_new(modes, 1);
  SDTResonator_setFragmentSize(surface, 1);
  if (type == 0) {
    striker = SDTResonator_new(1, 1);
    SDTResonator_setFragmentSize(striker, 1);
    SDTResonator_setWeight(striker, 0, mass);
    SDTResonator_setFrequency(striker, 0, 0);
    SDTResonator_setDecay(striker, 0, 0);
    SDTResonator_setGain(striker, 0, 0, 1);
    SDTResonator_setActiveModes(striker, 1);
    contact = SDTImpact_new();
    SDTInteractor_setFirstResonator(contact, striker);
    SDTInteractor_setSecondResonator(contact, surface);
    SDTImpact_setStiffness(contact, bound(stiffness, 1e5, 1e12));
    SDTImpact_setShape(contact, 1.5);
    SDTImpact_setDissipation(contact, bound(damping, 0, 12));
  } else {
    ball = SDTRolling_new();
    SDTRolling_setMass(ball, mass);
    scrape = SDTScraping_new();
  }
}

EX(mode) void mode(int i, double hz, double amplitude, double t60) {
  if (!surface || i < 0 || (unsigned)i >= SDTResonator_getNModes(surface)) return;
  SDTResonator_setWeight(surface, i, .035);
  SDTResonator_setFrequency(surface, i, bound(hz, 20, 20000));
  /* SDT uses exponential loss of 2 / decay. Convert a 60 dB decay time. */
  SDTResonator_setDecay(surface, i, bound(t60, .002, 10) / 3.45387763949);
  SDTResonator_setGain(surface, 0, i, sqrt(bound(amplitude, 0, 4)));
}

EX(start) void start(void) {
  if (!surface) return;
  SDTResonator_setActiveModes(surface, SDTResonator_getNModes(surface));
  ready = 1;
}

EX(texture) void texture(double roughness, double slipMs, double pressure) {
  if (!ball) return;
  rough = bound(roughness, 0, 1);
  slip = bound(slipMs, 0, 10);
  load = bound(pressure, 0, 3);
  if (!elapsed) previousLoad = load;
}

/* Two scales of seeded surface relief excite the same resonator. Rolling
 * responds to travel, scraping to surface slip. Both can occur together. */
static double surfaceForce(double pressure) {
  const double travel = fmax(speed, slip);
  distance += speed / RATE;
  const double noise = SDT_whiteNoise();
  slow += (noise - slow) * (.006 + .043 * travel);
  fast += (noise - fast) * fmin(.9, .095 + .35 * travel);
  const double relief = 4 * slow + (.07 + .24 * rough) * fast;
  const double pulse = SDTRolling_dsp(ball, relief) + SDT_gravity(SDTRolling_getMass(ball));
  const double drag = SDTScraping_dsp(scrape, fast);
  const double eccentricity = .76 + .24 * cos(SDT_TWOPI * distance / .047);
  /* Travel bindings can sit still for many seconds between movements.
   * Keep the double-precision resonator out of subnormal arithmetic with
   * the existing seeded noise, well below the Float32 pickup's range.
   * Do not change the noise clock or reset the contact between strokes. */
  excitation = .65 * excitation + .35 * pressure * (pulse * eccentricity - drag)
               + 1e-96 * noise;
  return excitation;
}

EX(block) void block(double end) {
  end = bound(end, 0, 10);
  const double increment = (end - speed) / FRAMES;
  if (ready && type == 1) {
    SDTRolling_setGrain(ball, .0015 + .006 * rough);
    SDTRolling_setDepth(ball, 35 + 210 * rough);
    SDTRolling_setVelocity(ball, .5 * (speed + end));
    SDTScraping_setGrain(scrape, .008 + .04 * rough);
    SDTScraping_setForce(scrape, .04 + .08 * rough);
    SDTScraping_setVelocity(scrape, slip);
  }
  for (int i = 0; i < FRAMES; i++) {
    samples[i] = 0;
    if (!ready) continue;
    if (type == 0 && elapsed < 400) {
      /* Launch the point mass once, then let both resonators interact for
       * the attack before continuing the surface's unforced decay. */
      double pickups[2];
      SDTInteractor_dsp(contact, 0, elapsed ? 0 : -speed, 0, 0, 0, 0, pickups);
    } else {
      if (type == 1) {
        const double pressure = previousLoad + (load - previousLoad) * (i + 1) / FRAMES;
        SDTResonator_applyForce(surface, 0, surfaceForce(pressure));
      }
      SDTResonator_dsp(surface);
    }
    const double x = SDTResonator_getVelocity(surface, 0);
    if (!isfinite(x) || fabs(x) > 1e4) {
      ready = 0;
      continue;
    }
    dc += .007 * (x - dc);
    last += .61 * (x - dc - last);
    samples[i] = (float)last;
    if (elapsed < 400) elapsed++;
    speed += increment;
  }
  previousLoad = load;
  speed = end;
}
