# Label Gmail — definitive (sync Enrico ↔ codice)

> Mailbox: **ticket@yocabe.com**  
> Convenzione: `to-ticket/{team}/{dominio}/{azione}`  
> ❌ Mai archiviare · ❌ Skip Inbox no — solo Applica etichetta

---

## Fase 1 — ✅ Quarantine / QS Return

### Label tecniche

| Label | Uso |
|-------|-----|
| `processed-ticket` | Email già ingestita |
| `ticket-error` | Ingest fallito |

### Label ingest

| Label Gmail | Filtro (incolla in «Ha le parole») | case_type |
|-------------|-------------------------------------|-----------|
| `to-ticket/ops/zfs/quarantine` | `(subject:("Quarantine Storage" OR "QS RETURN" OR "QS Return")) (from:zfs-support@zalando.de OR from:zalando@yocabe.com)` | `ops_zfs_quarantine` |

> Quarantine Storage e QS Return = **stessa label** (stesso playbook, 1 ticket per case_id).

### Come creare in Gmail

**Nome completo:** `to-ticket/ops/zfs/quarantine`

1. Impostazioni → Etichette → **Crea nuova etichetta**
2. Nome: `quarantine` annidata sotto `to-ticket/ops/zfs` (crea `ops` e `zfs` se mancano)
3. Filtri → Applica etichetta + **Segna come già letto**
4. **Non** Archivia / Elimina / Ignora

### Caveat From riscritto (2026-07-16)

Case **01408708** da `zalando@yocabe.com` (Canale Zalando), non `zfs-support@`. Tutti i filtri ZFS includono `OR from:zalando@yocabe.com`.

---

## Fase 2 — CREA ORA (Defect + Unsuccessful)

| Label | Filtro | case_type |
|-------|--------|-----------|
| `to-ticket/ops/zfs/defect` | `(subject:"Defect Return" -subject:"Unsuccessful") (from:zfs-support@zalando.de OR from:zalando@yocabe.com)` | `ops_zfs_defect_return` |
| `to-ticket/ops/zfs/unsuccessful-defect` | `(subject:"Unsuccessful Defect Return") (from:zfs-support@zalando.de OR from:zalando@yocabe.com)` | `ops_zfs_unsuccessful_defect` |

Stesse azioni filtro: label + segna letto.  
Routing codice già presente in `lib/email-label-routing.ts` e `TicketingIngest.gs`.

### Test ricerca

```
(subject:"Defect Return" -subject:"Unsuccessful") (from:zfs-support@zalando.de OR from:zalando@yocabe.com)
(subject:"Unsuccessful Defect Return") (from:zfs-support@zalando.de OR from:zalando@yocabe.com)
```

---

## Fase 3 — CS / altro (dopo ZFS stabile)

| Label | Filtro |
|-------|--------|
| `to-ticket/cs/zalando/inquiry` | `subject:("Inquiry to order" OR "Anfrage zu der Bestellung")` |
| `to-ticket/cs/zalando/refund` | (pattern rimborso — da definire) |
| `to-ticket/cs/partner/cancel` | `from:cafenoir.it subject:"ANNULLAMENTO ORDINI"` |

---

## Batch 2026-07-18 — filtri inbox (vedi anche `email-batch-2026-07-18.md`)

### no-ticket (crea ora)

| Label | Filtro |
|-------|--------|
| `no-ticket/zalando/dhl-on-demand` | `from:zalando@yocabe.com subject:"DHL On Demand Delivery"` ✅ già fatto |
| `no-ticket/zalando/newsletter` | `from:zalando@yocabe.com subject:("Partner newsletter" OR "Driving growth together" OR "end-of-season sale" OR "Back to School" OR "Ad Manager incentive" OR "Spring Tooling Update" OR "Summer Update" OR "Master your return rate" OR "Get ready for our")` |

### to-ticket OPS (crea ora — Goal #5 / catalogo)

| Label | Filtro |
|-------|--------|
| `to-ticket/ops/zalando/cxm` | `from:zalando@yocabe.com subject:("Zalando CXM:" OR "Assortment")` |
| `to-ticket/ops/zss/low-visibility` | `from:zfs-support@zalando.de subject:("Low Visibility" OR "Injection Times")` |
| `to-ticket/ops/catalog/retagging-eligible` | `from:zalando@yocabe.com subject:"eligible articles for automated retagging"` |
| `to-ticket/ops/catalog/zablo-ch` | `from:zalando@yocabe.com subject:("Country of Origin" OR "ZABLO_24")` |
| `to-ticket/ops/zfs/alm-return` | `from:zalando@yocabe.com subject:("ALM Inventory Check Return")` |
| `to-ticket/ops/zfs/dhl-in-transit` | `from:zalando@yocabe.com subject:("Your Zalando shipment is on its way" OR "Sendung wird verladen")` |

> **DHL “on its way” ≠ On Demand.** Serve tracking + avviso magazzino / match CNR — non `no-ticket`.

### One-shot compliance

| Label | Filtro |
|-------|--------|
| `to-ticket/ops/compliance/gdpr-delete` | `from:service@zalando.de subject:"Delete incorrectly delivered customer emails"` |

---

## Rumore — fuori dalla inbox

Cartella unica per le email che non sono un caso da lavorare: `no-ticket/rumore`.

| Label | Filtro | Inbox | Letta |
|-------|--------|-------|-------|
| `no-ticket/rumore` | `from:leone1947apparel.com subject:"Payment error"` | esce | sì |
| `no-ticket/rumore` | `from:carrerajeans.com subject:"Grazie per il tuo ordine"` | esce | sì |

Decisione Enrico, 17 dicembre 2026: i Payment error di Leone 1947 Apparel e le conferme d’ordine Carrera («Grazie per il tuo ordine») sono rumore. Si spostano in questa cartella e si segnano già letti. La cartella vale anche per il rumore che decideremo dopo.

Le prossime non le sposta Gmail da solo. Ogni 5 minuti il timer `yoc-ticketing-move-noise-mail` applica queste regole.

## Prenotazioni ritiro corriere

Cartella `no-ticket/corrieri/prenotazioni`. Non diventano ticket.

| Label | Filtro | Inbox | Letta |
|-------|--------|-------|-------|
| `no-ticket/corrieri/prenotazioni` | `subject:"Codice Prenotazione ritiro"` | esce | sì |

Decisione Enrico, 17 dicembre 2026: le conferme di prenotazione ritiro (Poste, codice CP…) si archiviano qui, già lette. Lo stesso timer le sposta ogni 5 minuti.

## Zalando — prezzi bloccati

Cartella `no-ticket/zalando/prezzi-bloccati`. Non diventano ticket.

| Label | Filtro | Inbox | Letta |
|-------|--------|-------|-------|
| `no-ticket/zalando/prezzi-bloccati` | `subject:"Price updates have been blocked"` | esce | sì |

Decisione Enrico, 17 dicembre 2026: «Price updates have been blocked» è un no-ticket Zalando. Si sposta qui, già letta. Lo stesso timer, ogni 5 minuti.

## Amazon — ordine venduto

Cartella `no-ticket/amazon/venduto`. Non diventano ticket.

| Label | Filtro | Inbox | Letta |
|-------|--------|-------|-------|
| `no-ticket/amazon/venduto` | `from:seller-notification@amazon.it subject:"Venduto, spedizione immediata"` | esce | sì |

Decisione Enrico, 17 dicembre 2026: la notifica «Venduto, spedizione immediata» è un no-ticket Amazon. Si sposta qui, già letta. Lo stesso timer, ogni 5 minuti.

---

## Solo vista — NO ingest (opzionale)

| Label | Filtro | Ticket? |
|-------|--------|---------|
| `no-ticket/zfs/case-created` | `from:donotreply@zalando.de subject:"We have created your case"` | No |
| `no-ticket/zfs/case-closed` | `subject:"has now been closed"` | No* |
| `no-ticket/zfs/survey` | `subject:"Did we answer all your questions"` | No |

\* Chiusura: l’ingest chiude il ticket se il messaggio arriva su thread già ticketizzato.

---

## Allineamento codice

| Sistema | Path |
|---------|------|
| Gmail | `to-ticket/ops/zfs/{quarantine\|defect\|unsuccessful-defect}` |
| `TicketingIngest.gs` → `INGEST_LABELS` | stessi string |
| `email-label-routing.ts` | stessi string → case_type |

**Path VECCHI:** `to-ticket/ops/zfs-quarantine`, `to-ticket/ops/zalando/quarantine` — non usare.

---

## Checklist Enrico

### Fase 1
- [x] Label `to-ticket/ops/zfs/quarantine` + filtro (con `zalando@`)
- [x] `processed-ticket` / `ticket-error`

### Fase 2 — da fare
- [ ] Label `to-ticket/ops/zfs/defect` + filtro sopra
- [ ] Label `to-ticket/ops/zfs/unsuccessful-defect` + filtro sopra
- [ ] SQL case types eseguito: `docs/sql/2026-07-15-ops-zfs-case-types.sql`
- [ ] SQL CNR: `docs/sql/2026-07-16-cnr-report-brand-assignees.sql`
- [ ] SQL partner → AM: `docs/sql/2026-07-16-partner-assignees.sql`

### CNR / Drive
- [ ] Cartella Drive `Ticketing/ZFS-CNR` (condivisa OPS)
- [ ] In Apps Script: `CONFIG.CNR_DRIVE_FOLDER_ID` = id cartella
- [ ] Copia aggiornata `TicketingIngest.gs` (allegati CNR)
- [ ] SQL migration run su Supabase

---

## Nomenclatura

```
to-ticket / ops / zfs / quarantine|defect|unsuccessful-defect
```
