# Rocket engine sizing suite

A command-line tool and Python package for preliminary liquid-rocket engine and stage sizing:

1. **Propellant performance** from chemical equilibrium (a CEA-style solver built on Cantera and the NASA Glenn thermodynamic data): chamber state, throat, c\*, C_F and Isp for shifting or frozen expansion.
2. **Thrust-chamber sizing**: throat and exit diameters and mass flow for a required thrust.
3. **Turbopump cycle power balance**: gas-generator and fuel-rich staged-combustion cycles, with real-fluid pump work for cryogens.
4. **Tanks and pressurant**: thin-wall tank sizing, a Lamé thick-wall check, and isothermal helium mass.
5. **Mass budget**: rocket equation and optimal (Lagrange) staging for a multi-stage vehicle.

Every model is checked against published reference values or closed-form solutions. `python validate.py` runs **82 cases, all passing**; see [results/validation.md](results/validation.md).

It complements my [De Laval nozzle simulator](https://harshjoshi7.github.io/de-laval-nozzle-simulator/), which solves the quasi-1D flow inside a nozzle. This suite does not re-solve nozzle flow. It answers the system-level questions: which mixture ratio, what chamber pressure, how large a throat, how much turbine power, how much propellant and structure.

**Live page:** https://harshjoshi7.github.io/rocket-engine-sizing/. The launcher lies on its side,
drawn to scale from the sized design. Drag a white bar on it to change the mixture ratios, the payload
or the width, or use the inputs under each stage. The page also opens three 3D views:

- the launcher on its pad, with the skin cut away to show the tanks;
- a cut-away of either thrust chamber, coloured by equilibrium gas temperature, with the
  plume at any altitude;
- a vertical launch, flown with the sized engines, with a flight display (mission clock,
  altitude, speed, acceleration, thrust, mass, propellant left, staging events and an
  altitude-time plot).

Keys: `1`, `2` and `3` open the views, `X` cuts the skin away, `L` launches, `R` resets the launch and `Esc` closes the 3D view.

![The page: the study launcher on its side, to scale, with the inputs under each stage](results/explorer_vehicle.png)

## Quick start

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe validate.py                      # validation report
.venv\Scripts\python.exe -m pytest -q                     # same cases as tests
.venv\Scripts\python.exe -m rocketsizing perf --fuel "CH4(L)" --ox "O2(L)" --of 3.5 --pc 100e5 --eps 30
.venv\Scripts\python.exe -m rocketsizing ofscan --fuel "H2(L)" --ox "O2(L)" --pc 60e5 --eps 80 --of-min 4 --of-max 7
.venv\Scripts\python.exe -m rocketsizing design configs/two_stage_hydrolox.json
```

**Run the explorer locally.** Serve the `web` folder, then open http://127.0.0.1:8771.
Three.js loads from the jsDelivr CDN, so internet access is needed.

```powershell
.venv\Scripts\python.exe -m http.server 8771 --bind 127.0.0.1 --directory web
```

Propellant names: `H2(L)`, `O2(L)`, `CH4(L)`, `RP-1`, `CH6N2(L)` (MMH), `N2O4(L)`. Inputs are SI: pressures in Pa, thrust in N.

Example output from the `perf` command above, LOX/methane at 100 bar, Ae/At 30, shifting equilibrium:

```
chamber:  T 3605.1 K   M 22.035 g/mol
throat:   T 3430.3 K   p 57.897 bar
exit:     T 2020.6 K   p 0.3777 bar
c*  1838.36 m/s
CF_vac 1.9379   Isp_vac 3562.52 m/s = 363.28 s
Isp at sea level 306.29 s  (pe/pa = 0.373; risk of flow separation, pe < 0.4 pa)
```

## Physics and method

### Chemical equilibrium (`rocketsizing/thermochem.py`)

The solver follows the CEA rocket problem described in NASA RP-1311 (Gordon & McBride 1994):

- **Reactants** use the assigned enthalpies from CEA's `thermo.inp`, so cryogenic liquids enter at their boiling points. Values: H2(L) −9.012 kJ/mol at 20.27 K, O2(L) −12.979 kJ/mol at 90.17 K, CH4(L) −89.233 kJ/mol at 111.64 K, RP-1 as CH1.95 at −24.72 kJ/mol, MMH(L) +54.2 kJ/mol, N2O4(L) −17.549 kJ/mol.
- **Chamber**: adiabatic, constant-pressure equilibrium (HP), with all neutral gas species of the relevant elements from Cantera's `nasa_gas.yaml` (NASA Glenn polynomials).
- **Expansion**: isentropic. Under *shifting* equilibrium the composition re-equilibrates at each pressure (SP). Under *frozen* flow the composition is fixed at the chamber or at the throat.
- **Throat**: the pressure where the mass flux G = ρu is maximum, with u = √(2(h₀ − h)). Then c\* = pc / G_t.
- **Exit**: found by solving for the pressure where G_t/G equals the requested area ratio. Isp_vac = u + p/(ρu). C_F = Isp·g₀/c\*.
- **One data correction**: Cantera's `nasa_gas.yaml` carries an older OH record (ΔHf(298) = 39.35 kJ/mol). CEA's current database uses Ruscic (2002), 37.28 kJ/mol. The suite overrides OH with the 9-coefficient record copied from CEA's `thermo.inp` ([github.com/nasa/cea](https://github.com/nasa/cea)). This reduced the Example 8 chamber-temperature error from 4.3 K to 1.0 K and the OH mole-fraction error from 4.8% to 0.4%.

### Ideal-rocket relations (`rocketsizing/ideal.py`)

Isentropic ideal-gas nozzle relations (NACA Report 1135; Sutton & Biblarz, *Rocket Propulsion Elements*, Ch. 3): area–Mach relation and its inverse, p/p₀ and T/T₀, c\*, C_F with pressure thrust, and the infinite-expansion C_F limit. These are used as closed-form checks and for quick estimates.

### Sizing and cycles (`rocketsizing/sizing.py`)

| Model | Relation | Source |
|---|---|---|
| Thrust chamber | At = F / (C_F pc); ṁ = pc At / c\* | Sutton & Biblarz Ch. 3 |
| Pump power | P = ṁ Δh_s / η. Δh_s is the real-fluid isentropic enthalpy rise for LOX, LCH4 and LH2 (Cantera pure fluids); otherwise Δp/ρ | Sutton & Biblarz Ch. 10; Humble, Henry & Larson Ch. 5 |
| Turbine work | w = η cp T_in [1 − PR^−(k−1)/k], with T, cp and k of the GG or preburner gas from equilibrium | same |
| Gas generator | Turbine flow solved so turbine power = pump power. The GG exhaust is dumped, so the effective Isp = Isp_main · ṁ_main / ṁ_total | Humble, Henry & Larson Ch. 5 |
| Staged combustion (fuel-rich) | All fuel plus enough oxidiser for the preburner O/F drive the turbine. The turbine pressure ratio (and so the pump discharge pressures) is solved for the power balance | same |
| Pump discharge pressure | pc × (1 + injector Δp fraction) + cooling-jacket Δp on the fuel side | assumption, set in config |
| Tanks | Cylinder p r/t, hemispherical heads p r/(2t), checked against Lamé | Roark, Tables 13.1 and 13.5 |
| Pressurant | Isothermal ideal-gas helium mass balance | Humble, Henry & Larson Ch. 6 |
| Staging | Tsiolkovsky equation; minimum lift-off mass by Lagrange multipliers | Curtis, *Orbital Mechanics for Engineering Students*, Sec. 11.6 |

## Validation

Run `python validate.py`; the full table is in [results/validation.md](results/validation.md). Each case cites its source.

| Group | What is compared | Worst error |
|---|---|---|
| **NASA CEA, RP-1311 Example 8.** LOX/LH2, O/F 5.55, 53.3 bar, shifting | Reactant enthalpy, Tc, molar mass, throat p and T, c\*, H2O and OH fractions, plus Ae/At, Isp, Isp_vac and C_F at 3 pressure ratios and 3 area ratios | c\* 0.002%; Tc 1.0 K (0.03%); Isp 0.005%; Ae/At 0.03%; OH fraction 0.4%. Exit pressure up to 1.1%, because the reference prints only 2 significant figures (0.047 bar) |
| **NASA CEA, RP-1311 Example 12.** MMH/N2O4, O/F 2.5, 68.9 bar, frozen at the throat | Enthalpy, Tc, molar mass, throat T and molar mass, c\*, plus exit T, Isp and Isp_vac at Ae/At 5 to 200 | c\* 0.016%; Isp 0.018%; exit T 0.11% |
| **Argon expansion vs closed form** | The equilibrium-expansion code applied to a monatomic gas (cp = 5/2 R exactly) must give the k = 5/3 ideal nozzle | c\*, throat p/pc, exit p and C_F agree to better than 4×10⁻⁷ |
| **NACA 1135 tables** | A/A\*, p/p₀ and T/T₀ at M = 2 and 3; inverse Mach; infinite-expansion C_F; thrust identity | within table rounding |
| **NIST WebBook (SRD 69)** | LOX, LCH4 and LH2 densities at 1 atm | 0.01%, 0.05%, 0.22% |
| **Pump and turbine models** | LOX real-fluid Δh_s vs Δp/ρ; ideal-gas turbine work vs Cantera isentropic Δh with cp(T) | 0.8%; 0.7% |
| **NASA SP-125 A-1 stage engine** (LOX/RP-1 gas generator, 750 klbf) | Turbine work, pump shaft power and turbine gas flow against the worked example | 0.29%, 0.27%, 0.19% |
| **Cycle closure** | Turbine power = pump power (GG and SC); GG effective-Isp bookkeeping | machine precision |
| **Structures** | Thin-wall hoop stress; thin-wall vs Lamé at t/r = 0.01; tank volume geometry; helium mass conservation | as expected |
| **Staging** | Equal split for identical stages; Δv sum; Tsiolkovsky round trip; Lagrange optimum vs independent Nelder–Mead minimum for three dissimilar stages | 1.3×10⁻⁸ on lift-off mass |

Tolerances in the table are set looser than the errors achieved, so that small version-to-version changes in the data files do not cause false failures. The actual errors are reported for every case.

## Example design study

`configs/two_stage_hydrolox.json` describes an illustrative two-stage launcher: a LOX/RP-1 booster and a LOX/LH2 upper stage. Every assumed input is labelled in the file (efficiencies, structural coefficients, Δv, tank material). Running `python -m rocketsizing design` writes [results/two_stage_hydrolox_report.md](results/two_stage_hydrolox_report.md) and the plot below. Selected computed results:

- **Upper-stage engine** (LOX/LH2, O/F 5.5, 60 bar, Ae/At 80, 150 kN): ideal c\* 2337.8 m/s. With assumed η_c\* = η_CF = 0.98, delivered vacuum Isp is 447.2 s. Throat diameter 129 mm, exit diameter 1.15 m, mass flow 34.2 kg/s.
- **Booster engine** (LOX/RP-1, O/F 2.4, 100 bar, Ae/At 16, 1.8 MN vacuum): delivered chamber Isp 320.6 s in vacuum and 291.6 s at sea level. Its gas generator (O/F 0.408, 1033 K) needs 3.74% of the total flow, so the effective vacuum Isp is 308.6 s. pe/pa = 0.72, so no separation is predicted by the Summerfield estimate.
- **Upper-stage turbopump**:
  - *Gas generator* (O/F 0.9, 884 K, turbine PR 20): needs 1.40% of the total flow, so the effective Isp falls from 447.2 s to 440.9 s.
  - *Staged combustion* (O/F 0.8, 789 K): a turbine pressure ratio of only 1.16 balances the pumps, because all the fuel drives the turbine. It needs a preburner at 83.6 bar.
- **Optimal staging** for a 5 t payload and 9.4 km/s: 2834 m/s from stage 1 and 6566 m/s from stage 2. Lift-off mass is 115.3 t (4.34% payload fraction); lift-off T/W is 1.45. With a closed-cycle booster (no dumped flow) the lift-off mass would be 110.0 t.
- **Tank consistency check**: the upper-stage tank shells come out at 23% of the assumed stage-2 structural mass. The LH2 tank, at 72.9 m³, dominates volume.

![Ideal vacuum Isp against mixture ratio and area ratio](results/two_stage_hydrolox_performance.png)

The left plot shows the classical result that the optimum Isp O/F for LOX/LH2 lies well below stoichiometric (7.94). It also shows that frozen flow moves the optimum richer (about 4.1 vs 5.1) and costs up to about 30 s at high O/F, where recombination energy matters most.

## Interactive explorer

![Stage-1 engine cut-away at sea level](results/explorer_engine.png)

A browser cannot run Cantera, so the explorer works in two layers:

1. **Equilibrium data, pre-computed.** `tools/make_tables.py` runs the validated Python
   models on grids and writes `web/data/tables.json` (about 20 s to generate):
   - shifting-equilibrium expansion for LOX/LH2, LOX/CH4 and LOX/RP-1, over O/F (step
     0.1 to 0.2), chamber pressure 2 to 25 MPa (8 levels), and 90 static pressures from
     the chamber to p/pc = 2e-5;
   - fuel-rich gas-generator and preburner gas at O/F 0.5 to 1.6 and 2 to 60 MPa. Below
     O/F 0.5 the gas-only equilibrium fails or is unphysical;
   - real-fluid isentropic pump enthalpy rise for LOX, LH2 and LCH4.

   The browser interpolates these tables: cubic in O/F and log(pc), and monotone cubic in
   log(Ae/At).
2. **Everything else, ported line by line** to JavaScript (`web/js/rocket.js`): engine sizing,
   sea-level and altitude Isp, the gas-generator iteration, the staged-combustion power
   balance, tanks and optimal staging.

`node tests/js/check_port.mjs` compares the browser code with exact Python results at points
off the table grid. pytest also runs it when Node.js is installed. Result:
[`results/js_port_check.md`](results/js_port_check.md), **41 of 41 checks pass**:

| Check | Largest relative difference |
|---|---|
| Vacuum Isp, 36 random (propellant, O/F, pc, Ae/At) points | 6.9e-6 |
| Chamber temperature, c\* | 8.4e-6 |
| Exit pressure / exit temperature | 1.5e-3 / 1.9e-3 |
| Gas-generator gas T, cp, k (18 random points) | 7e-4 |
| Full design study (`configs/two_stage_hydrolox.json`): Isp, mass flows, diameters, GG flow, staged-combustion pressure ratio, booster GG flow and temperature, lift-off mass, propellant masses, tank lengths | 4.4e-6 |

What the explorer adds, and what is drawn only:

- **Altitude.** Thrust and Isp at altitude use Isp(pa) = Isp_vac - pa (Ae/At) c\*/pc, the same
  relation as the sea-level value, with US Standard Atmosphere 1976 pressure. The Summerfield
  separation flag is pe < 0.4 pa.
- **Chamber contour (drawing only).** The thrust from the 1-D model does not depend on it.
  Assumed values:
  - characteristic length L\* 0.9 m (LOX/LH2), 1.0 m (LOX/CH4) and 1.15 m (LOX/RP-1);
  - contraction ratio 2.5;
  - 30 deg convergent half-angle, with throat radii 1.5 Rt upstream and 0.382 Rt downstream;
  - an 80% bell drawn as a parabola from 30 deg to 8 deg.

  These are not an optimised Rao contour.
- **Gas-temperature colours** are the equilibrium temperatures at each local area ratio,
  from the tables.
- **Plume shape and glow** are illustrative. Shock-diamond spacing follows the rough
  1.3 De sqrt(pe/pa) rule.
- **Stage-1 tanks** use the same thin-wall model as the upper stage. The Python study sizes
  only the upper-stage tanks. RP-1 density is assumed to be 810 kg/m^3, because it is not a
  Cantera fluid.
- **Stage-1 engine count** multiplies the per-engine thrust for lift-off T/W. The staging
  itself is unchanged.
- **Launch site** (pad, flame trench, launch mount, service tower, terrain and sky) is
  scenery scaled to the vehicle. Nothing is computed from it.
- **Launch** is a 1-D vertical rise with the sized engines' thrust at the local ambient
  pressure and constant mass flow. There is no drag and no pitch-over, so it shows burn
  times and staging, not an orbit. The flight uses a frozen copy of the design taken at
  launch (`web/js/launch.js`) and a fixed 5 ms integration step, so it does not depend on
  the frame rate. Panel edits made during a flight are applied only after Reset. Gravity
  is constant, and a stage whose thrust is below its weight falls back. The upper stage of the
  study case is in that position (T/W 0.40), so with one stage-1 engine it climbs, then sinks
  during its burn. Turbine flow empties the tanks but adds no thrust.
- **No solution.** When the inputs have no staging solution, every derived panel is
  cleared and Launch is disabled until the inputs are valid again. Infeasible inputs
  include Δv above the structural limit Σ c·ln(1/ε) and a stage-1 engine whose 1-D
  sea-level Isp is negative.

## Assumptions and limitations

- **Ideal performance basis.** The equilibrium results are one-dimensional, adiabatic and inviscid, exactly as in CEA. Divergence, boundary-layer, kinetic and combustion losses enter only through the user-chosen η_c\* and η_CF. The suite does not predict them.
- **Finite-area combustors** (CEA's `fac` option) and condensed species are not modelled. The validated cases are gas-only, which suits the propellants here. RP-1 is represented as CH1.95 with CEA's enthalpy, not as a real surrogate mixture.
- **Turbopump models are power balances only.** There is no pump head–flow map, NPSH or cavitation check, no turbine stage design, no heat pick-up in the cooling jacket, and no line losses beyond the fractions in the config. Turbine gas is treated with constant cp and k at the inlet state. This agrees with the variable-cp isentropic expansion to 0.7% for the validated case.
- **Booster gas generator.** Equilibrium chemistry does not describe very fuel-rich kerosene, so LOX/RP-1 gas properties come from Table 6-4 of NASA SP-125 (O/F 0.32 to 0.516, 894 to 1200 K). The first table row is left out because its mixture ratio is not legible in the scan. LOX/CH4 and LOX/LH2 boosters use the equilibrium gas at the same O/F as the upper stage; at O/F 0.9 the LOX/CH4 gas is about 1290 K, above the roughly 1200 K practical turbine limit given in SP-125. The upper-stage pump and turbine efficiencies, pressure drops and turbine pressure ratio are reused, the RP-1 density of 810 kg/m³ is assumed, and exhaust thrust is neglected. The A-1 comparison uses that engine's published efficiencies and pressures, so it checks the power balance, not these assumed inputs.
- **Staged combustion** is modelled as fuel-rich, single-preburner. The oxidiser-rich and full-flow variants are not included.
- **Tanks** are thin-wall membranes sized for pressure only. Buckling, axial loads, insulation, slosh baffles and the common bulkhead are not included. That is why the tank mass is only a fraction of the assumed structural mass.
- **Staging** uses a single Δv requirement with losses lumped in. The booster Isp is the mean of its sea-level and vacuum values, a crude trajectory average, reduced by the gas-generator flow. No trajectory is flown.
- **Cryogenic properties** come from the Reynolds (1979) equations of state shipped with Cantera, not the current NIST reference equations. The difference is under 0.3% in density for the validated states.
- **Scope of validation.** Passing these cases shows the code reproduces CEA and the textbook relations for the conditions tested. It does not validate the illustrative design values, which depend on assumed inputs.

## Project layout

```
rocketsizing/
  thermochem.py      equilibrium chemistry, expansion, liquid properties
  ideal.py           ideal-gas nozzle relations
  sizing.py          chamber, cycles, tanks, pressurant, staging
  reference_data.py  CEA Example 8 and 12 reference values
  validation.py      all validation cases
  design.py          JSON-driven design study
  report.py          markdown report and plots
  __main__.py        command-line interface
tools/make_tables.py equilibrium tables for the browser explorer
web/                 the live page (Three.js): index.html, js/rocket.js (port), js/stack.js (where
                     the parts sit), js/view.js (the 3D), js/app.js; fonts/ holds Archivo (SIL Open Font License)
tests/js/            browser port vs exact Python (check_port.mjs, reference.json);
                     launch snapshot, mass balance, step convergence, infeasible inputs (check_launch.mjs)
configs/             design inputs
results/             generated validation report, design report, plots
tests/               pytest wrapper around the validation cases
validate.py
```

## References

- S. Gordon and B. J. McBride, *Computer Program for Calculation of Complex Chemical Equilibrium Compositions and Applications*, NASA RP-1311, Parts I (1994) and II (1996). Examples reproduced at [nasa.github.io/cea](https://nasa.github.io/cea/).
- B. J. McBride, M. J. Zehe and S. Gordon, *NASA Glenn Coefficients for Calculating Thermodynamic Properties of Individual Species*, NASA TP-2002-211556.
- D. G. Goodwin et al., *Cantera* 3.2.0, [cantera.org](https://cantera.org).
- Ames Research Staff, *Equations, Tables, and Charts for Compressible Flow*, NACA Report 1135, 1953.
- G. P. Sutton and O. Biblarz, *Rocket Propulsion Elements*, 9th ed., Wiley, 2017.
- R. W. Humble, G. N. Henry and W. J. Larson, *Space Propulsion Analysis and Design*, McGraw-Hill, 1995.
- D. K. Huzel and D. H. Huang, *Design of Liquid Propellant Rocket Engines*, NASA SP-125, 1967, [NTRS 19710019929](https://ntrs.nasa.gov/citations/19710019929).
- W. C. Young and R. G. Budynas, *Roark's Formulas for Stress and Strain*, 7th ed., McGraw-Hill.
- H. D. Curtis, *Orbital Mechanics for Engineering Students*, Elsevier.
- E. W. Lemmon, M. O. McLinden and D. G. Friend, *Thermophysical Properties of Fluid Systems*, NIST Chemistry WebBook, SRD 69.
- W. C. Reynolds, *Thermodynamic Properties in SI*, Stanford University, 1979.

## Licence

MIT, see [LICENSE](LICENSE). The thermochemical data from NASA CEA (Apache 2.0) and Cantera keep their own
licences, and so does three.js.
