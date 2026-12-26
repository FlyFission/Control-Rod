# Framework identifier lists

Public-domain NIST identifiers that CRGO orientation pointers are checked against (`tools/check_governance_ontology.py`). These files hold identifiers only, with no control text.

| File | What it holds | Source | Rows | SHA-256 |
| --- | --- | --- | --- | --- |
| `sp800-53r5-active-ids.txt` | Active SP 800-53 controls and enhancements (withdrawn ones left out) | SP 800-53 Rev. 5.2.0 OSCAL catalog | 1014 | `2c3bc594f45221fecabb71767f41574b61c720b66fc2dafb92933e13e1c4be7f` |
| `ai-rmf-1.0-subcategory-ids.txt` | AI RMF 1.0 subcategories | NIST AI 100-1, Table 1 to Table 4 | 72 | `de8c5429113a0aff5fd4a476497043914163324380354b32baba9be1fe45485b` |
| `sp800-171r3-to-sp800-53r5.csv` | Official SP 800-171 Rev. 3 to SP 800-53 mapping | NIST `sp800-171r3-cui-overlay.xlsx`, sheet CUI Overlay, rows tailored `CUI` | 156 | `d7d68181b1f81efe7464f099b559c45261b804f212e36371892298df480121df` |

A control's `sp800_171r3` pointers are derived from its `sp800_53` pointers through the official mapping, never typed. A 171 requirement is listed when it maps to one of the control's SP 800-53 IDs, or to an enhancement of one. To rewrite them after changing `sp800_53`:

```bash
python3 tools/check_governance_ontology.py --write-derived
```
