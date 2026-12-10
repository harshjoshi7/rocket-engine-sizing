"""Published reference results used for validation.

NASA CEA, RP-1311 example problems, as reproduced in the NASA CEA documentation
(McBride & Gordon, NASA RP-1311, 1996; outputs from https://nasa.github.io/cea/,
examples/rocket/example8 and example12). U.S. Government work, public domain.
Values copied as printed (SI).
"""

# Example 8: H2(L)/O2(L), O/F = 5.55157, pc = 53.3172 bar, infinite-area combustor,
# shifting equilibrium. Reactants H2(L) at 20.27 K, O2(L) at 90.17 K.
# Columns: chamber, throat, pc/p = 10, 100, 1000 (supersonic), then Ae/At = 25, 50, 75.
EX8 = dict(
    of=5.55157, pc_bar=53.3172, frozen=False,
    T_c=3383.845, MW_c=12.716, h_c_kJkg=-1026.05, s_kJkgK=18.659, gamma_s_c=1.145,
    T_t=3185.673, p_t_bar=30.655, cstar=2332.34,
    pressure_ratio_points=[  # (pc/p, Ae/At, T, Isp_vac m/s, Isp m/s, Cf)
        (10.0, 2.350, 2567.340, 3515.549, 2967.386, 1.2723),
        (100.0, 12.238, 1759.893, 4167.551, 3882.127, 1.6645),
        (1000.0, 68.753, 1115.867, 4541.167, 4380.811, 1.8783),
    ],
    area_ratio_points=[  # (Ae/At, p bar, T, Isp_vac, Isp, Cf)
        (25.0, 0.205, 1468.163, 4348.510, 4124.410, 1.7684),
        (50.0, 0.081, 1219.613, 4487.303, 4309.122, 1.8476),
        (75.0, 0.047, 1088.640, 4554.913, 4399.121, 1.8861),
    ],
    x_c={"H2O": 0.63456, "H2": 0.29479, "OH": 0.033341, "H": 0.033498, "O": 0.0020678, "O2": 0.0017218},
)

# Example 12: CH6N2(L)/N2O4(L), O/F = 2.5, pc = 1000 psia (68.948 bar), equilibrium in the
# chamber and to the throat, frozen composition from the throat onwards (n_frz = 2).
EX12 = dict(
    of=2.5, pc_bar=68.9476, frozen=True,
    T_c=3382.319, MW_c=23.845, h_c_kJkg=199.89, s_kJkgK=10.949,
    T_t=3203.673, p_t_bar=39.814, MW_t=24.125, cstar=1707.92,
    area_ratio_points=[  # (Ae/At, p bar, T, Isp_vac, Isp, Cf)
        (5.0, 2.068, 1868.526, 2770.175, 2514.019, 1.472),
        (10.0, 0.790, 1549.626, 2925.428, 2729.780, 1.598),
        (25.0, 0.228, 1202.295, 3078.093, 2937.008, 1.720),
        (50.0, 0.090, 983.296, 3165.016, 3054.053, 1.788),
        (100.0, 0.035, 796.165, 3233.386, 3146.170, 1.842),
        (200.0, 0.014, 637.715, 3287.032, 3218.748, 1.885),
    ],
)
