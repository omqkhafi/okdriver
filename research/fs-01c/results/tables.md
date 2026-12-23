rules.json sha256 796fd2bd20da44073721caad6c702d08d3f5be750f2060e905c1697f4c71fc09
Outcome (c). Null check holds: {"before":{"bun":true,"node":true},"after":{"bun":true,"node":true}}.

### before, bun, 1 caller, 1 connection

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 44.1 | 43.9 | 1.000 | 0.995 to 1.003 | 0.007 | null-holds |
| A/A | cpu | 17.5 | 17.5 | 1.000 | 0.995 to 1.004 | 0.009 | null-holds |
| s2 | wall | 43.7 | 47.5 | 1.085 | 1.079 to 1.091 | 0.011 | measurable |
| s2 | cpu | 17.7 | 21.8 | 1.225 | 1.211 to 1.243 | 0.027 | measurable |
| s3 | wall | 47.9 | 47.9 | 1.000 | 0.997 to 1.003 | 0.006 | pass |
| s3 | cpu | 21.6 | 21.6 | 1.000 | 0.995 to 1.004 | 0.009 | pass |
| s4 | wall | 48.1 | 49.0 | 1.017 | 1.012 to 1.021 | 0.009 | pass |
| s4 | cpu | 21.8 | 22.6 | 1.037 | 1.033 to 1.042 | 0.009 | pass |
| s5 | wall | 48.7 | 49.8 | 1.023 | 1.018 to 1.029 | 0.011 | pass |
| s5 | cpu | 22.6 | 23.6 | 1.048 | 1.038 to 1.064 | 0.025 | inconclusive |

### before, bun, 64 callers over 8 connections

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 8.4 | 8.4 | 1.001 | 0.991 to 1.010 | 0.019 | null-holds |
| A/A | cpu | 8.1 | 8.1 | 0.999 | 0.987 to 1.012 | 0.026 | null-holds |
| s2 | wall | 8.6 | 14.6 | 1.721 | 1.684 to 1.758 | 0.043 | measurable |
| s2 | cpu | 8.4 | 14.7 | 1.782 | 1.738 to 1.824 | 0.048 | measurable |
| s3 | wall | 14.5 | 14.6 | 1.005 | 0.993 to 1.018 | 0.025 | pass |
| s3 | cpu | 14.6 | 14.7 | 1.004 | 0.993 to 1.017 | 0.024 | pass |
| s4 | wall | 14.6 | 17.5 | 1.190 | 1.162 to 1.204 | 0.036 | measurable |
| s4 | cpu | 14.7 | 17.8 | 1.197 | 1.169 to 1.210 | 0.035 | measurable |
| s5 | wall | 17.6 | 19.9 | 1.131 | 1.124 to 1.140 | 0.014 | measurable |
| s5 | cpu | 17.9 | 20.3 | 1.137 | 1.128 to 1.147 | 0.017 | measurable |

### before, node, 1 caller, 1 connection

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 48.4 | 48.4 | 0.999 | 0.996 to 1.004 | 0.008 | null-holds |
| A/A | cpu | 23.3 | 23.3 | 0.999 | 0.991 to 1.010 | 0.020 | null-holds |
| s2 | wall | 49.1 | 55.4 | 1.125 | 1.121 to 1.128 | 0.006 | measurable |
| s2 | cpu | 24.7 | 33.3 | 1.345 | 1.305 to 1.368 | 0.048 | measurable |
| s3 | wall | 55.0 | 55.4 | 1.010 | 1.006 to 1.014 | 0.007 | pass |
| s3 | cpu | 32.1 | 32.4 | 1.006 | 1.000 to 1.013 | 0.013 | pass |
| s4 | wall | 54.9 | 56.7 | 1.030 | 1.025 to 1.034 | 0.009 | pass |
| s4 | cpu | 31.3 | 33.4 | 1.059 | 1.049 to 1.076 | 0.025 | inconclusive |
| s5 | wall | 56.7 | 58.0 | 1.028 | 1.020 to 1.034 | 0.014 | pass |
| s5 | cpu | 33.2 | 35.3 | 1.064 | 1.046 to 1.080 | 0.032 | inconclusive |

### before, node, 64 callers over 8 connections

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 12.9 | 13.0 | 1.005 | 0.993 to 1.017 | 0.023 | null-holds |
| A/A | cpu | 13.8 | 13.8 | 1.002 | 0.993 to 1.019 | 0.026 | null-holds |
| s2 | wall | 13.5 | 24.0 | 1.783 | 1.744 to 1.840 | 0.054 | measurable |
| s2 | cpu | 14.8 | 26.6 | 1.817 | 1.771 to 1.881 | 0.060 | measurable |
| s3 | wall | 23.8 | 23.8 | 1.006 | 1.001 to 1.010 | 0.010 | pass |
| s3 | cpu | 26.3 | 26.4 | 1.007 | 1.000 to 1.013 | 0.012 | pass |
| s4 | wall | 23.3 | 25.9 | 1.106 | 1.102 to 1.112 | 0.009 | measurable |
| s4 | cpu | 25.7 | 29.3 | 1.136 | 1.128 to 1.144 | 0.014 | measurable |
| s5 | wall | 25.5 | 26.8 | 1.048 | 1.036 to 1.057 | 0.021 | inconclusive |
| s5 | cpu | 28.9 | 30.3 | 1.045 | 1.031 to 1.067 | 0.034 | inconclusive |

### after, bun, 1 caller, 1 connection

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 45.1 | 45.1 | 1.000 | 0.995 to 1.004 | 0.008 | null-holds |
| A/A | cpu | 18.1 | 18.1 | 1.000 | 0.996 to 1.004 | 0.008 | null-holds |
| s2 | wall | 45.4 | 45.7 | 1.007 | 1.004 to 1.009 | 0.005 | pass |
| s2 | cpu | 18.5 | 18.8 | 1.012 | 1.005 to 1.018 | 0.012 | pass |
| s3 | wall | 45.5 | 45.5 | 1.000 | 0.995 to 1.004 | 0.009 | pass |
| s3 | cpu | 18.4 | 18.5 | 1.002 | 0.999 to 1.005 | 0.006 | pass |
| s4 | wall | 45.5 | 45.5 | 1.000 | 0.996 to 1.005 | 0.009 | pass |
| s4 | cpu | 18.7 | 18.8 | 1.007 | 0.997 to 1.013 | 0.016 | pass |
| s5 | wall | 45.7 | 46.0 | 1.005 | 1.001 to 1.008 | 0.008 | pass |
| s5 | cpu | 18.9 | 19.1 | 1.010 | 1.003 to 1.017 | 0.014 | pass |

### after, bun, 64 callers over 8 connections

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 9.1 | 9.1 | 1.001 | 0.993 to 1.010 | 0.017 | null-holds |
| A/A | cpu | 9.0 | 8.9 | 0.999 | 0.991 to 1.009 | 0.017 | null-holds |
| s2 | wall | 9.3 | 9.8 | 1.057 | 1.046 to 1.065 | 0.018 | inconclusive |
| s2 | cpu | 9.2 | 9.7 | 1.067 | 1.055 to 1.077 | 0.021 | measurable |
| s3 | wall | 9.6 | 9.5 | 0.997 | 0.986 to 1.003 | 0.018 | pass |
| s3 | cpu | 9.5 | 9.4 | 0.996 | 0.987 to 1.006 | 0.019 | pass |
| s4 | wall | 9.6 | 9.0 | 0.941 | 0.932 to 0.947 | 0.017 | pass |
| s4 | cpu | 9.5 | 8.9 | 0.930 | 0.920 to 0.939 | 0.020 | pass |
| s5 | wall | 9.1 | 9.8 | 1.081 | 1.062 to 1.095 | 0.031 | measurable |
| s5 | cpu | 8.9 | 9.8 | 1.093 | 1.074 to 1.112 | 0.035 | measurable |

### after, node, 1 caller, 1 connection

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 48.3 | 48.2 | 0.998 | 0.994 to 1.001 | 0.007 | null-holds |
| A/A | cpu | 23.1 | 23.2 | 0.997 | 0.984 to 1.016 | 0.032 | null-holds |
| s2 | wall | 48.4 | 48.7 | 1.007 | 1.001 to 1.012 | 0.011 | pass |
| s2 | cpu | 24.3 | 25.5 | 1.049 | 0.989 to 1.091 | 0.098 | inconclusive |
| s3 | wall | 48.7 | 48.8 | 1.003 | 0.996 to 1.009 | 0.013 | pass |
| s3 | cpu | 23.9 | 23.9 | 1.002 | 0.986 to 1.014 | 0.028 | pass |
| s4 | wall | 49.1 | 50.0 | 1.023 | 1.016 to 1.030 | 0.013 | pass |
| s4 | cpu | 25.5 | 27.0 | 1.023 | 0.977 to 1.156 | 0.168 | inconclusive |
| s5 | wall | 50.4 | 51.1 | 1.011 | 1.005 to 1.016 | 0.011 | pass |
| s5 | cpu | 27.0 | 28.1 | 1.038 | 1.032 to 1.044 | 0.012 | pass |

### after, node, 64 callers over 8 connections

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 13.4 | 13.4 | 1.012 | 0.984 to 1.026 | 0.042 | null-holds |
| A/A | cpu | 14.2 | 14.2 | 1.012 | 0.983 to 1.030 | 0.047 | null-holds |
| s2 | wall | 13.9 | 15.4 | 1.115 | 1.046 to 1.166 | 0.109 | inconclusive |
| s2 | cpu | 15.0 | 16.9 | 1.125 | 1.021 to 1.183 | 0.148 | inconclusive |
| s3 | wall | 14.0 | 14.0 | 0.987 | 0.967 to 1.011 | 0.045 | pass |
| s3 | cpu | 14.9 | 15.0 | 0.990 | 0.966 to 1.007 | 0.042 | pass |
| s4 | wall | 15.4 | 14.3 | 0.940 | 0.886 to 0.985 | 0.106 | inconclusive |
| s4 | cpu | 16.6 | 15.9 | 0.928 | 0.894 to 1.043 | 0.154 | inconclusive |
| s5 | wall | 14.7 | 16.2 | 1.132 | 1.080 to 1.170 | 0.080 | measurable |
| s5 | cpu | 16.4 | 18.3 | 1.145 | 1.085 to 1.236 | 0.130 | inconclusive |

### full, bun, 1 caller, 1 connection

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| full-before | wall | 46.6 | 54.8 | 1.168 | 1.155 to 1.182 | 0.023 | measurable |
| full-before | cpu | 19.1 | 27.1 | 1.407 | 1.386 to 1.425 | 0.028 | measurable |
| full-after | wall | 46.7 | 47.2 | 1.009 | 1.005 to 1.016 | 0.010 | pass |
| full-after | cpu | 19.2 | 19.8 | 1.030 | 1.020 to 1.039 | 0.018 | pass |

### full, bun, 64 callers over 8 connections

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| full-before | wall | 10.1 | 23.7 | 2.306 | 2.214 to 2.401 | 0.081 | measurable |
| full-before | cpu | 9.7 | 24.3 | 2.498 | 2.447 to 2.541 | 0.038 | measurable |
| full-after | wall | 10.2 | 10.7 | 1.049 | 1.024 to 1.067 | 0.040 | inconclusive |
| full-after | cpu | 9.7 | 10.3 | 1.068 | 1.058 to 1.081 | 0.022 | measurable |

### full, node, 1 caller, 1 connection

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| full-before | wall | 50.0 | 60.0 | 1.196 | 1.187 to 1.206 | 0.016 | measurable |
| full-before | cpu | 25.9 | 39.2 | 1.491 | 1.454 to 1.545 | 0.060 | measurable |
| full-after | wall | 50.3 | 52.3 | 1.043 | 1.030 to 1.054 | 0.023 | inconclusive |
| full-after | cpu | 25.9 | 30.0 | 1.161 | 1.137 to 1.182 | 0.040 | measurable |

### full, node, 64 callers over 8 connections

| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |
|---|---|---|---|---|---|---|---|
| full-before | wall | 13.8 | 28.1 | 2.054 | 2.001 to 2.106 | 0.051 | measurable |
| full-before | cpu | 14.8 | 32.2 | 2.174 | 2.100 to 2.297 | 0.090 | measurable |
| full-after | wall | 14.0 | 16.6 | 1.190 | 1.110 to 1.280 | 0.143 | inconclusive |
| full-after | cpu | 15.1 | 18.7 | 1.261 | 1.147 to 1.338 | 0.154 | inconclusive |

### Steps

| set | step | contract | bun | node | both |
|---|---|---|---|---|---|
| before | s2 | WireCore | measurable | measurable | measurable |
| before | s3 | Transport (not a candidate, ADR 044 decision 1) | pass | pass | pass |
| before | s4 | ExecutionCoordinator + ConnectionPool | measurable | measurable | measurable |
| before | s5 | Session, CodecRegistry, error mapper, descriptor (client and session) | measurable | inconclusive | measurable |
| after | s2 | WireCore | measurable | inconclusive | measurable |
| after | s3 | Transport (not a candidate, ADR 044 decision 1) | pass | pass | pass |
| after | s4 | ExecutionCoordinator + ConnectionPool | pass | inconclusive | inconclusive |
| after | s5 | Session, CodecRegistry, error mapper, descriptor (client and session) | measurable | measurable | measurable |
