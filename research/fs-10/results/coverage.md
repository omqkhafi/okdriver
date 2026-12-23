## marked

| class | label | queries | reported | refused | misreported |
| --- | --- | ---: | ---: | ---: | ---: |
| static | extract | 24 | 24 | 0 | 0 |
| fragment | extract | 11 | 11 | 0 | 0 |
| fragment | safe | 1 | 0 | 1 | 0 |
| conditional | extract | 10 | 10 | 0 | 0 |
| list | extract | 9 | 9 | 0 | 0 |
| identifier | extract | 4 | 4 | 0 | 0 |
| raw | extract | 1 | 1 | 0 | 0 |
| dynamic | refuse | 12 | 0 | 12 | 0 |
| trap | safe | 20 | 14 | 6 | 0 |
| dialect | extract | 9 | 9 | 0 | 0 |
| planted | extract | 15 | 15 | 0 | 0 |

`{"queries":116,"statements":186,"misreports":0,"falseErrors":0,"missed":1,"extractRefused":0,"refuseReported":0,"unobservedVariants":8,"falseIfNotesWereErrors":4}`

## unmarked-optimistic

| class | label | queries | reported | refused | misreported |
| --- | --- | ---: | ---: | ---: | ---: |
| static | extract | 24 | 24 | 0 | 0 |
| fragment | extract | 11 | 11 | 0 | 0 |
| fragment | safe | 1 | 0 | 0 | 1 |
| conditional | extract | 10 | 10 | 0 | 0 |
| list | extract | 9 | 9 | 0 | 0 |
| identifier | extract | 4 | 4 | 0 | 0 |
| raw | extract | 1 | 1 | 0 | 0 |
| dynamic | refuse | 12 | 1 | 0 | 11 |
| trap | safe | 20 | 14 | 2 | 4 |
| dialect | extract | 9 | 9 | 0 | 0 |
| planted | extract | 15 | 15 | 0 | 0 |

`{"queries":116,"statements":186,"misreports":16,"falseErrors":5,"missed":1,"extractRefused":0,"refuseReported":12,"unobservedVariants":33,"falseIfNotesWereErrors":4}`

## unmarked-strict

| class | label | queries | reported | refused | misreported |
| --- | --- | ---: | ---: | ---: | ---: |
| static | extract | 24 | 24 | 0 | 0 |
| fragment | extract | 11 | 11 | 0 | 0 |
| fragment | safe | 1 | 0 | 1 | 0 |
| conditional | extract | 10 | 10 | 0 | 0 |
| list | extract | 9 | 4 | 5 | 0 |
| identifier | extract | 4 | 4 | 0 | 0 |
| raw | extract | 1 | 1 | 0 | 0 |
| dynamic | refuse | 12 | 0 | 12 | 0 |
| trap | safe | 20 | 14 | 6 | 0 |
| dialect | extract | 9 | 8 | 1 | 0 |
| planted | extract | 15 | 15 | 0 | 0 |

`{"queries":116,"statements":186,"misreports":0,"falseErrors":0,"missed":1,"extractRefused":6,"refuseReported":0,"unobservedVariants":8,"falseIfNotesWereErrors":4}`
