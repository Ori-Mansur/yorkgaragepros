<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Settings</h2>
          <span class="sub-brand">Businesses, admins and permissions, file links, backups (owner only)</span>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <!-- ===== One-time upgrade of existing business records ===== -->
      <section class="section-group" v-if="upgrades.length">
        <label class="section-label">Update business records (one time)</label>
        <p class="muted" style="margin-top: 0">
          Pages now read each business's URL name and features from its record. These fields are missing and will be
          <strong>added</strong> (nothing existing is changed or removed). A copy of each record is saved first, so this can be undone.
          Ticks are suggested from each business's presets and pricing; adjust before applying.
        </p>
        <div v-for="u in upgrades" :key="u.id" class="summary-card" style="margin-bottom: 12px">
          <strong>{{ u.name }}</strong> <span class="muted">(id {{ u.id }})</span>
          <div class="muted" style="font-size: 13px; margin: 6px 0">
            Adds: {{ Object.keys(u.add).join(", ") }}<template v-if="u.add.slug">. URL: /admin/{{ u.add.slug }}/</template><template v-if="u.add.emailFromAddress">. From address: {{ u.add.emailFromAddress }}</template>
          </div>
          <div v-if="u.add.features" class="adm-row" style="font-size: 13px">
            <label v-for="f in FEATURES" :key="f.key" class="adm-row" style="gap: 6px">
              <input type="checkbox" v-model="u.add.features[f.key]" /> {{ f.label }}
            </label>
          </div>
        </div>
        <label v-if="legacyCount" class="input-wrapper" style="max-width: 420px">
          <span class="field-hint">Records from before phase 2 ({{ legacyCount }}) belong to</span>
          <select v-model="legacyOwner">
            <option value="">(decide later)</option>
            <option v-for="b in list" :key="b.id" :value="b.id">{{ b.name }}</option>
          </select>
        </label>
        <button class="adm-btn primary" style="margin-top: 12px" :disabled="busy" @click="applyUpgrades">Apply</button>
      </section>

      <!-- ===== Businesses ===== -->
      <section class="section-group">
        <label class="section-label">Businesses</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Business</th><th>URL</th><th>Features</th><th>Status</th><th></th></tr></thead>
            <tbody>
              <tr v-for="b in list" :key="b.id">
                <td data-label="Business">
                  <span class="badge" :style="{ background: b.colorPrimary || '#334155', color: '#0f172a' }">&nbsp;</span>
                  <strong>{{ b.name }}</strong>
                  <div v-if="b.ownsLegacyRecords" class="muted" style="font-size: 11px">owns records from before phase 2</div>
                </td>
                <td data-label="URL" class="muted">/admin/{{ slugOf(b) }}/</td>
                <td data-label="Features" class="muted" style="font-size: 12px">{{ featureList(b) || "—" }}</td>
                <td data-label="Status"><span class="badge" :class="b.active === false ? 'void' : 'paid'">{{ b.active === false ? "Inactive" : "Active" }}</span></td>
                <td><button class="adm-btn small" @click="editBusiness(b)">Edit</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <button class="add-btn" style="margin-top: 12px" @click="editBusiness(null)">+ ADD BUSINESS</button>

        <div v-if="edit" class="summary-card adm-stack" style="margin-top: 16px">
          <strong>{{ edit.id ? `Edit ${edit.name}` : "New business" }}</strong>
          <div class="grid-layout">
            <label class="input-wrapper"><span class="field-hint">Display name</span><input v-model="edit.name" /></label>
            <label class="input-wrapper"><span class="field-hint">Legal / registered name</span><input v-model="edit.legalName" /></label>
            <label class="input-wrapper">
              <span class="field-hint">URL name (/admin/…/)</span>
              <input v-model.trim="edit.slug" placeholder="e.g. tireswap" />
            </label>
            <label class="input-wrapper"><span class="field-hint">HST number</span><input v-model="edit.hstNumber" /></label>
            <label class="input-wrapper">
              <span class="field-hint">HST filing frequency</span>
              <select v-model="edit.hstFiling.frequency">
                <option v-for="f in HST_FREQUENCIES" :key="f.value" :value="f.value">{{ f.label }}</option>
              </select>
            </label>
            <label class="input-wrapper"><span class="field-hint">Fiscal year end (MM-DD)</span><input v-model.trim="edit.hstFiling.fiscalYearEnd" placeholder="12-31" inputmode="numeric" /></label>
            <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="edit.hstFiling.individual" /> Sole proprietor (Dec 31 year end: pay by Apr 30, file by Jun 15)</label>
            <label class="input-wrapper"><span class="field-hint">Phone</span><input v-model="edit.phone" /></label>
            <label class="input-wrapper"><span class="field-hint">Email shown on documents</span><input v-model="edit.email" /></label>
            <label class="input-wrapper"><span class="field-hint">Customer replies go to</span><input v-model="edit.replyTo" /></label>
            <label class="input-wrapper"><span class="field-hint">Website</span><input v-model="edit.website" /></label>
            <label class="input-wrapper"><span class="field-hint">Address</span><AddressInput v-model="edit.address" /></label>
            <label class="input-wrapper"><span class="field-hint">Logo (path on this site)</span><input v-model="edit.logoUrl" placeholder="/logo.png" /></label>
            <label class="input-wrapper"><span class="field-hint">Accent colour</span><input v-model="edit.colorPrimary" placeholder="#f59e0b" /></label>
            <label class="input-wrapper"><span class="field-hint">Header colour</span><input v-model="edit.colorDark" placeholder="#1e293b" /></label>
            <label class="input-wrapper"><span class="field-hint">Default deposit %</span><input type="number" v-model.number="edit.defaultDepositPct" /></label>
            <label class="input-wrapper"><span class="field-hint">Google review link</span><input v-model="edit.googleReviewUrl" placeholder="https://g.page/r/..." /></label>
            <label class="input-wrapper"><span class="field-hint">HomeStars profile link</span><input v-model="edit.homestarsUrl" /></label>
            <label class="input-wrapper"><span class="field-hint">Order in switcher</span><input type="number" v-model.number="edit.sort" /></label>
          </div>
          <label class="input-wrapper"><span class="field-hint">Default notes on new documents</span><textarea v-model="edit.defaultNotes" rows="2"></textarea></label>

          <label class="section-label" style="margin-top: 8px">Email (invoices, receipts and review requests send with these)</label>
          <div class="grid-layout">
            <label class="input-wrapper"><span class="field-hint">From address</span><input v-model.trim="edit.emailFromAddress" placeholder="you@example.com" /></label>
            <label class="input-wrapper"><span class="field-hint">From name</span><input v-model="edit.emailFromName" :placeholder="edit.name" /></label>
            <label class="input-wrapper"><span class="field-hint">Reply-to address</span><input v-model.trim="edit.replyTo" :placeholder="edit.emailFromAddress || 'same as From'" /></label>
            <label class="input-wrapper"><span class="field-hint">Inbox / label for supplier receipts (later)</span><input v-model.trim="edit.receiptsInbox" placeholder="e.g. Receipts/Supplier" /></label>
          </div>
          <p v-if="sendAsWarning" class="adm-msg">{{ sendAsWarning }}</p>
          <div v-if="edit.id" class="adm-row">
            <input v-model.trim="testTo" type="email" :placeholder="OWNER_EMAIL" style="width: 260px" />
            <button class="adm-btn" :disabled="busy" @click="sendTest">Send test email</button>
            <span v-if="testState" class="badge" :class="testState.state === 'SUCCESS' ? 'paid' : testState.state === 'ERROR' ? 'void' : 'open'">{{ testState.state }}</span>
            <span v-if="testState?.error" class="muted" style="font-size: 12px">{{ testState.error }}</span>
          </div>
          <p v-if="edit.id" class="muted" style="font-size: 12px">The test uses the saved settings; save first. Check the "From" line of the email you receive.</p>

          <label class="section-label" style="margin-top: 8px">Customer messages (sent with the document link)</label>
          <p class="muted" style="font-size: 12px; margin: 0">
            Leave a box empty to use the default shown in it. Placeholders: {greeting} {firstName} {business} {docType} {number} {total} {balance}
            {balanceLine} {link} {review} {contactLine}. {review} becomes the review line below, only on invoices and receipts, and only when the
            Google review link is set. There are no separate review messages.
          </p>
          <label class="input-wrapper"><span class="field-hint">Text message</span><textarea v-model="edit.messageTemplates.smsText" rows="3" :placeholder="DEFAULT_TEMPLATES.smsText"></textarea></label>
          <label class="input-wrapper"><span class="field-hint">Email subject</span><input v-model="edit.messageTemplates.emailSubject" :placeholder="DEFAULT_TEMPLATES.emailSubject" /></label>
          <label class="input-wrapper"><span class="field-hint">Email message (the PDF is attached)</span><textarea v-model="edit.messageTemplates.emailText" rows="8" :placeholder="DEFAULT_TEMPLATES.emailText"></textarea></label>
          <label class="input-wrapper"><span class="field-hint">Review line ({review})</span><textarea v-model="edit.messageTemplates.reviewText" rows="2" :placeholder="DEFAULT_TEMPLATES.reviewText"></textarea></label>
          <details class="summary-card" style="padding: 10px 12px">
            <summary style="cursor: pointer; min-height: 32px">Preview (sample invoice)</summary>
            <p class="field-hint" style="margin: 8px 0 4px">TEXT ({{ msgPreview.sms.length }} characters)</p>
            <div style="white-space: pre-wrap; font-size: 13px; overflow-wrap: anywhere">{{ msgPreview.sms }}</div>
            <p class="field-hint" style="margin: 12px 0 4px">EMAIL: {{ msgPreview.subject }}</p>
            <div style="white-space: pre-wrap; font-size: 13px; overflow-wrap: anywhere">{{ msgPreview.emailText }}</div>
          </details>

          <label class="section-label" style="margin-top: 8px">Lead sources (one per line)</label>
          <textarea v-model="leadSourcesText" rows="4"></textarea>

          <label class="section-label" style="margin-top: 8px">Bookkeeping</label>
          <div class="grid-layout">
            <label class="input-wrapper"><span class="field-hint">Warranty length (months)</span><input type="number" inputmode="numeric" min="0" v-model.number="edit.warrantyMonths" /></label>
            <label class="input-wrapper"><span class="field-hint">Warranty wording</span><input v-model="edit.warrantyText" placeholder="1 year parts and labour" /></label>
          </div>
          <label class="input-wrapper">
            <span class="field-hint">Partners on profit share (one per line: Name, default %)</span>
            <textarea v-model="partnersText" rows="2" placeholder="Alex Smith, 50"></textarea>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Expense categories (one per line: CRA T2125 line code, then name). Empty = CRA starting list.</span>
            <textarea v-model="categoriesText" rows="6"></textarea>
          </label>

          <label class="section-label" style="margin-top: 8px">Features</label>
          <div class="adm-stack" style="font-size: 14px">
            <label v-for="f in FEATURES" :key="f.key" class="adm-row" style="gap: 8px"><input type="checkbox" v-model="edit.features[f.key]" /> {{ f.label }}</label>
          </div>

          <label class="section-label" style="margin-top: 8px">Numbering defaults (used when a sequence is set up on its Numbering page)</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead><tr><th>Type</th><th>Prefix</th><th>Padding</th></tr></thead>
              <tbody>
                <tr v-for="t in DOC_TYPE_KEYS" :key="t">
                  <td data-label="Type">{{ DOC_TYPES[t] }}</td>
                  <td data-label="Prefix"><input v-model.trim="edit.prefixes[t]" placeholder="(none)" style="width: 100px" /></td>
                  <td data-label="Padding"><input type="number" min="0" max="10" v-model.number="edit.numberPad[t]" style="width: 70px" /></td>
                </tr>
              </tbody>
            </table>
          </div>

          <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="edit.ownsLegacyRecords" /> Owns records from before phase 2 (shown in its document list until the data cleanup)</label>
          <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="edit.active" /> Active (shown in the switcher)</label>
          <div class="adm-row">
            <button class="adm-btn primary" :disabled="busy" @click="saveBiz">{{ edit.id ? "Save" : "Add business" }}</button>
            <button class="adm-btn" @click="edit = null">Cancel</button>
          </div>
        </div>
      </section>

      <!-- ===== Vehicles (shared by all businesses) ===== -->
      <section class="section-group">
        <label class="section-label">Vehicles</label>
        <p class="muted" style="margin-top: 0">Shared by all businesses. Each trip records its vehicle; odometer readings and business-use % are per vehicle (Mileage).</p>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Nickname</th><th>Vehicle</th><th>VIN</th><th>Plate</th><th>Status</th><th></th></tr></thead>
            <tbody>
              <tr v-if="!vehicles.length"><td colspan="6" class="muted">No vehicles yet.</td></tr>
              <tr v-for="v in vehicles" :key="v.id">
                <td data-label="Nickname"><strong>{{ v.name }}</strong></td>
                <td data-label="Vehicle">{{ [v.year, v.make, v.model, v.trim].filter(Boolean).join(" ") || "—" }}</td>
                <td data-label="VIN" style="font-family: monospace; font-size: 12px">{{ v.vin || "—" }}</td>
                <td data-label="Plate">{{ v.plate || "—" }}</td>
                <td data-label="Status"><span class="badge" :class="v.active === false ? 'void' : 'paid'">{{ v.active === false ? "Inactive" : "Active" }}</span></td>
                <td><button class="adm-btn small" @click="editVehicle(v)">Edit</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <button class="add-btn" style="margin-top: 12px" @click="editVehicle(null)">+ ADD VEHICLE BY VIN</button>
        <div v-if="vehicleForm" class="summary-card adm-stack" style="margin-top: 12px">
          <label class="input-wrapper">
            <span class="field-hint">VIN (17 characters){{ vinLocked ? " · cannot be changed" : "" }}</span>
            <input
              v-model="vehicleForm.vin"
              :disabled="vinLocked"
              maxlength="20"
              autocapitalize="characters"
              autocomplete="off"
              spellcheck="false"
              placeholder="e.g. 3VWC57BU6KM123456"
              style="font-family: monospace; letter-spacing: 1px"
              @input="vinChanged"
            />
          </label>
          <p v-if="vinCheck.error && vehicleForm.vin" class="adm-msg bad" style="margin: 0">{{ vinCheck.error }}</p>
          <p v-else-if="vinDuplicate" class="adm-msg bad" style="margin: 0">This VIN is already in the list ({{ vinDuplicate.name }}).</p>
          <p v-else-if="vinCheck.warning" class="adm-msg" style="margin: 0">{{ vinCheck.warning }}</p>
          <div class="adm-row" v-if="!vinLocked">
            <button class="adm-btn" :disabled="!!vinCheck.error || !!vinDuplicate || decoding" @click="decode">{{ decoding ? "Decoding…" : "Decode VIN" }}</button>
            <span v-if="vehicleForm.decodedAtISO" class="muted" style="font-size: 12px">Filled in from NHTSA; edit anything below.</span>
          </div>
          <p v-if="decodeNote" class="muted" style="font-size: 12px; margin: 0">NHTSA: {{ decodeNote }}</p>
          <div class="grid-layout">
            <label class="input-wrapper"><span class="field-hint">Nickname</span><input v-model="vehicleForm.name" placeholder="e.g. Golf" /></label>
            <label class="input-wrapper"><span class="field-hint">Plate</span><input v-model="vehicleForm.plate" autocapitalize="characters" /></label>
            <label class="input-wrapper"><span class="field-hint">Year</span><input v-model="vehicleForm.year" inputmode="numeric" /></label>
            <label class="input-wrapper"><span class="field-hint">Make</span><input v-model="vehicleForm.make" /></label>
            <label class="input-wrapper"><span class="field-hint">Model</span><input v-model="vehicleForm.model" /></label>
            <label class="input-wrapper"><span class="field-hint">Trim</span><input v-model="vehicleForm.trim" /></label>
          </div>
          <label v-if="vinCheck.warning && !vinLocked" class="adm-row" style="font-size: 14px; gap: 8px">
            <input type="checkbox" v-model="vinConfirmed" /> I checked it: this VIN is correct
          </label>
          <label class="adm-row" style="font-size: 14px; gap: 8px"><input type="checkbox" v-model="vehicleForm.active" /> Active</label>
          <p v-if="vehicleError" class="adm-msg bad" style="margin: 0">{{ vehicleError }}</p>
          <div class="adm-row">
            <button class="adm-btn primary" :disabled="busy" @click="saveVeh">Save vehicle</button>
            <button class="adm-btn" @click="vehicleForm = null">Cancel</button>
          </div>
        </div>
      </section>

      <!-- ===== Email account ===== -->
      <section class="section-group">
        <label class="section-label">Email account</label>
        <p class="muted" style="margin-top: 0">
          The Gmail account the Trigger Email extension sends with. A business can send as another address only if it is added in that Gmail
          account under Settings &gt; Accounts &gt; "Send mail as"; otherwise Gmail shows this account as the sender.
        </p>
        <div class="adm-row">
          <input v-model.trim="smtpAccount" type="email" placeholder="the Gmail address used by the extension" style="width: 300px" />
          <button class="adm-btn" :disabled="busy" @click="saveSmtp">Save</button>
        </div>
      </section>

      <!-- ===== Admins & permissions ===== -->
      <section class="section-group">
        <label class="section-label">Admins and business access</label>
        <p class="muted" style="margin-top: 0">
          One Google login for all businesses. {{ OWNER_EMAIL }} (owner) can open every business and this page. Other admins only see the
          businesses ticked here; access is enforced by the database rules, not just the screen.
        </p>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Admin</th>
                <th>All businesses</th>
                <th v-for="b in list" :key="b.id">{{ b.name }}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in admins" :key="a.id">
                <td><strong>{{ a.id }}</strong></td>
                <td data-label="All businesses"><input type="checkbox" v-model="a.allBusinesses" /></td>
                <td v-for="b in list" :key="b.id" :data-label="b.name">
                  <input type="checkbox" :disabled="a.allBusinesses" :checked="a.allBusinesses || a.businesses.includes(b.id)" @change="toggle(a, b.id, $event.target.checked)" />
                </td>
                <td>
                  <div class="adm-row">
                    <button class="adm-btn small primary" :disabled="busy" @click="saveAdmin(a)">Save</button>
                    <button class="adm-btn small danger" :disabled="busy" @click="removeAdmin(a.id)">Remove</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!admins.length"><td :colspan="list.length + 3" class="muted">No other admins.</td></tr>
            </tbody>
          </table>
        </div>
        <div class="adm-row" style="margin-top: 10px">
          <input v-model="newAdmin" type="email" placeholder="partner@gmail.com" style="width: 260px" />
          <button class="adm-btn" :disabled="busy" @click="addAdmin">Add admin (no access yet)</button>
        </div>
      </section>

      <!-- ===== Old public links ===== -->
      <section class="section-group">
        <label class="section-label">Old public file links</label>
        <p class="muted" style="margin-top: 0">
          Files used to get public download links ("…?alt=media&amp;token=…") that worked for anyone who had them. Revoking turns those links
          off. The files themselves are kept, and admins can still open them here.
        </p>
        <div class="adm-row">
          <button class="adm-btn" :disabled="busy" @click="revoke(true)">Check (dry run)</button>
          <button class="adm-btn danger" :disabled="busy || !dryRun" @click="revoke(false)">Revoke all links</button>
        </div>
        <div v-if="dryRun" class="adm-msg" style="margin-top: 12px">
          {{ dryRun.dryRun ? "Dry run" : "Done" }}: {{ dryRun.totalFiles }} files, {{ dryRun.withToken }} with a public link<span v-if="!dryRun.dryRun"
            >, {{ dryRun.revoked }} revoked</span
          >.
          <span v-for="(n, f) in dryRun.byFolder" :key="f"> {{ f }}/: {{ n }}.</span>
        </div>
      </section>

      <!-- ===== Backups ===== -->
      <section class="section-group">
        <label class="section-label">Backups</label>
        <p class="muted" style="margin-top: 0">
          Every night at 3:30 the whole database and every stored file (receipts, PDFs, photos) are copied to a private Google Cloud bucket
          and to Cloudflare R2 (off-site). Kept: the last 30 days, one per month for 12 months, and one per year forever. You get a text if
          a backup fails.
        </p>
        <p v-if="backupMsg" class="adm-msg" :class="backupMsg.kind" style="margin: 0 0 12px; word-break: break-word">{{ backupMsg.text }}</p>
        <p v-if="!backupsLoaded" class="muted">Loading…</p>
        <p v-else-if="!backupList.length" class="muted">No backups yet.</p>
        <dl v-else class="adm-kv">
          <dt>Last backup</dt>
          <dd>
            {{ when(lastBackup.startedAtISO) }} <span class="badge" :class="badgeOf(lastBackup.status)">{{ statusText(lastBackup.status) }}</span>
          </dd>
          <dt>Size</dt>
          <dd>{{ lastBackup.totalBytes != null ? size(lastBackup.totalBytes) : "—" }}<span v-if="lastBackup.files" class="muted"> · {{ lastBackup.files.count }} files</span></dd>
          <dt>Copies</dt>
          <dd>{{ copies(lastBackup) }}</dd>
          <template v-if="lastBackup.error || lastBackup.r2?.error">
            <dt>Problem</dt>
            <dd style="word-break: break-word">{{ lastBackup.error || lastBackup.r2.error }}</dd>
          </template>
          <template v-if="lastGood && lastGood.id !== lastBackup.id">
            <dt>Last good backup</dt>
            <dd>{{ when(lastGood.startedAtISO) }} <span class="badge" :class="badgeOf(lastGood.status)">{{ statusText(lastGood.status) }}</span></dd>
          </template>
          <dt>Restore test</dt>
          <dd v-if="serverTest">
            <span class="badge unpaid">running</span> since {{ when(isoOf(serverTest.sinceMs)) }}<span v-if="serverTest.stage" class="muted"> · {{ serverTest.stage }}…</span>
          </dd>
          <dd v-else-if="staleTest">
            <span class="badge void">stopped</span> The test started {{ when(isoOf(staleTest.sinceMs)) }} stopped before finishing<span v-if="staleTest.stage">
              (at: {{ staleTest.stage }})</span
            >. Run it again.
          </dd>
          <dd v-else-if="lastTest">
            {{ when(lastTest.finishedAtISO) }} <span class="badge" :class="badgeOf(lastTest.status)">{{ lastTest.status === "ok" ? "passed" : "failed" }}</span>
            <span v-if="lastTest.backupId" class="muted"> (backup of {{ when(idToIso(lastTest.backupId)) }})</span>
          </dd>
          <dd v-else class="muted">Not run yet</dd>
        </dl>
        <ul v-if="!serverTest && !staleTest && lastTest?.checks?.length" class="muted" style="margin: 8px 0 0; padding-left: 18px; font-size: 13px; word-break: break-word">
          <li v-for="c in lastTest.checks" :key="c.name">{{ c.ok ? "✓" : "✗" }} {{ c.name }}: {{ c.detail }}</li>
          <li v-if="lastTest.note">{{ lastTest.note }}</li>
        </ul>
        <div class="adm-row" style="margin-top: 12px">
          <button class="adm-btn primary" :disabled="busy || backupBusy" @click="backupNow">Back up now</button>
          <button class="adm-btn" :disabled="busy || backupBusy || !lastGood" @click="testRestore">Test restore</button>
          <button class="adm-btn small" :disabled="busy" @click="loadBackups">Refresh</button>
        </div>
        <p v-if="serverBackup" class="adm-msg" style="margin: 12px 0 0">
          Backup running since {{ when(isoOf(serverBackup.sinceMs)) }}. This can take a few minutes; this page updates by itself, and you can leave it.
        </p>
        <p v-else-if="serverTest || backupRunning" class="adm-msg" style="margin: 12px 0 0">
          {{ serverTest ? "Restore test running." : backupRunning }} This can take a few minutes; this page updates by itself, and you can leave it.
        </p>
        <p class="muted" style="font-size: 13px">
          "Test restore" loads the latest backup into a separate temporary database, compares it with the live counts, checks the files in
          both copies, then deletes the test copy. Live data is never touched.
        </p>
        <div v-if="backupList.length" class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Backup</th>
                <th>Status</th>
                <th class="num">Size</th>
                <th>Copies</th>
                <th>Kept as</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="b in backupList.slice(0, 10)" :key="b.id">
                <td><strong>{{ when(b.startedAtISO) }}</strong><span v-if="b.trigger === 'manual'" class="muted"> (manual)</span></td>
                <td data-label="Status"><span class="badge" :class="badgeOf(b.status)">{{ statusText(b.status) }}</span></td>
                <td data-label="Size" class="num">{{ b.totalBytes != null ? size(b.totalBytes) : "—" }}</td>
                <td data-label="Copies">{{ copies(b) }}</td>
                <td data-label="Kept as">{{ b.deletedAtISO ? "deleted" : (b.keepAs || []).join(", ") || "—" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import AddressInput from "./AddressInput.vue";
import { computed, inject, onMounted, onUnmounted, ref } from "vue";
import { addDoc, collection, deleteDoc, doc, getDocs, limit, orderBy, query, serverTimestamp, setDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db } from "../../../js/firebase.js";
import { OWNER_EMAIL, currentUser } from "../../../js/adminAuth.js";
import {
  DOC_TYPE_KEYS,
  FEATURES,
  blankBusiness,
  createBusiness,
  loadBusinesses,
  saveBusiness,
  slugOf,
  sortedBusinesses,
  validateSlug,
} from "../../../js/admin/businesses.js";
import { DOC_TYPES } from "../../../js/admin/money.js";
import { getDoc } from "firebase/firestore";
import { deliveryState, sendTestEmail } from "../../../js/admin/mail.js";
import { loadVehicles, saveVehicle } from "../../../js/admin/expenses.js";
import { decodeVin, validateVin } from "../../../js/admin/vin.js";
import { LEAD_SOURCES } from "../../../js/admin/pricing.js";
import { T2125_CATEGORIES } from "../../../js/admin/bookkeeping.js";
import { DEFAULT_TEMPLATES, renderMessages } from "../../../js/admin/messages.js";
import { HST_FREQUENCIES } from "../../../js/admin/reminders.js";

const { businesses } = inject("admin");
const list = computed(() => sortedBusinesses(businesses.value));
const admins = ref([]);
const newAdmin = ref("");
const edit = ref(null);
const dryRun = ref(null);
const upgrades = ref([]);
const legacyCount = ref(0);
const legacyOwner = ref("");
const busy = ref(false);
const smtpAccount = ref("");
const vehicles = ref([]);
const vehicleForm = ref(null);
const vinConfirmed = ref(false);
const decoding = ref(false);
const decodeNote = ref("");
const vehicleError = ref("");
// A VIN, once saved, cannot change (rules too).
const vinLocked = computed(() => !!(vehicleForm.value?.id && vehicles.value.find((x) => x.id === vehicleForm.value.id)?.vin));
const vinCheck = computed(() => (vehicleForm.value?.vin ? validateVin(vehicleForm.value.vin) : { vin: "", error: "", warning: "" }));
const vinDuplicate = computed(() => {
  const vin = vinCheck.value.vin;
  return vin.length === 17 ? vehicles.value.find((x) => x.id !== vehicleForm.value?.id && String(x.vin || "").toUpperCase() === vin) : null;
});
function editVehicle(v) {
  vehicleError.value = "";
  decodeNote.value = "";
  vinConfirmed.value = false;
  vehicleForm.value = v ? { trim: "", vin: "", ...v } : { vin: "", name: "", plate: "", year: "", make: "", model: "", trim: "", active: true };
}
function vinChanged() {
  vinConfirmed.value = false;
  decodeNote.value = "";
}
async function decode() {
  decoding.value = true;
  vehicleError.value = "";
  try {
    const d = await decodeVin(vinCheck.value.vin);
    Object.assign(vehicleForm.value, { year: d.year, make: d.make, model: d.model, trim: d.trim, decodedAtISO: new Date().toISOString() });
    decodeNote.value = d.note;
  } catch (e) {
    vehicleError.value = e.message;
  } finally {
    decoding.value = false;
  }
}
async function saveVeh() {
  const f = vehicleForm.value;
  vehicleError.value = "";
  if (!vinLocked.value) {
    if (!f.vin) return (vehicleError.value = "Enter the VIN (17 characters).");
    if (vinCheck.value.error) return (vehicleError.value = vinCheck.value.error);
    if (vinDuplicate.value) return (vehicleError.value = `This VIN is already in the list (${vinDuplicate.value.name}).`);
    if (vinCheck.value.warning && !vinConfirmed.value) return (vehicleError.value = "Tick \"I checked it\" to save a VIN whose check digit does not add up.");
  }
  const data = { ...f, vin: vinLocked.value ? f.vin : vinCheck.value.vin };
  const ok = await run(() => saveVehicle(data, vehicles.value), `${f.name || "Vehicle"} saved.`);
  if (ok) {
    vehicleForm.value = null;
    vehicles.value = await loadVehicles();
  } else vehicleError.value = error.value;
}
const testTo = ref("");
const testState = ref(null);
const partnersText = computed({
  get: () => (edit.value?.partners || []).map((p) => `${p.name}, ${p.defaultPct ?? 0}`).join("\n"),
  set: (v) =>
    (edit.value.partners = v
      .split("\n")
      .map((l) => l.split(","))
      .filter(([n]) => n && n.trim())
      .map(([n, pct]) => ({ name: n.trim(), defaultPct: Math.min(100, Math.max(0, Number(pct) || 0)) }))),
});
const categoriesText = computed({
  get: () => (edit.value?.expenseCategories?.length ? edit.value.expenseCategories : T2125_CATEGORIES).map((c) => `${c.code} ${c.name}`.trim()).join("\n"),
  set: (v) =>
    (edit.value.expenseCategories = v
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const m = l.match(/^(\d{4})\s+(.+)$/);
        return m ? { code: m[1], name: m[2].trim() } : { code: "", name: l };
      })),
});
const leadSourcesText = computed({
  get: () => (edit.value?.leadSources?.length ? edit.value.leadSources : LEAD_SOURCES).join("\n"),
  set: (v) => (edit.value.leadSources = v.split("\n").map((x) => x.trim()).filter(Boolean)),
});
// Customer messages: what the business's templates give for a sample invoice.
const msgPreview = computed(() =>
  renderMessages({
    business: edit.value || {},
    doc: { type: "INVOICE", number: "INV-1001", total: 1130, balance: 630, dueDate: "2027-01-15", depositPct: 0 },
    link: "https://example.com/d/sample-link",
    customerName: "Jordan Smith",
  })
);
const sendAsWarning = computed(() => {
  const from = String(edit.value?.emailFromAddress || "").toLowerCase();
  const acct = smtpAccount.value.toLowerCase();
  if (!from) return "No From address yet: emails for this business cannot be sent until it is set.";
  if (acct && from !== acct) return `Gmail can only send as ${from} if it is set up in ${acct} under "Send mail as" (Gmail settings > Accounts). Otherwise Gmail will show ${acct} as the sender. Use "Send test email" to check.`;
  return "";
});
const error = ref("");
const notice = ref("");

const featureList = (b) => FEATURES.filter((f) => b.features?.[f.key]).map((f) => f.label.split(" (")[0].split(",")[0]).join(" · ");

async function run(fn, ok) {
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await fn();
    if (ok) notice.value = ok;
    return true;
  } catch (e) {
    console.error(e);
    error.value = e.message;
    return false;
  } finally {
    busy.value = false;
  }
}

async function reloadBusinesses() {
  businesses.value = await loadBusinesses({ fresh: true });
}

async function loadAdmins() {
  const a = await getDocs(collection(db, "admins"));
  admins.value = a.docs.map((d) => ({ id: d.id, allBusinesses: d.data().allBusinesses === true, businesses: [...(d.data().businesses || [])] }));
}

/** Businesses created before the business routes are missing slug/features: propose additions from their data. */
async function buildUpgrades() {
  const need = list.value.filter((b) => !b.slug || !b.features || b.ownsLegacyRecords === undefined || (!b.emailFromAddress && b.replyTo));
  if (!need.length) return (upgrades.value = []);
  const [presetSnap, settingsSnap, docsSnap] = await Promise.all([
    getDocs(collection(db, "presets")),
    getDocs(collection(db, "settings")),
    getDocs(collection(db, "documents")),
  ]);
  const presets = presetSnap.docs.map((d) => d.data());
  const pricing = Object.fromEntries(settingsSnap.docs.map((d) => [d.id, d.data()]));
  const legacy = docsSnap.docs.map((d) => d.data()).filter((d) => !d.bizId);
  legacyCount.value = legacy.length;
  // Suggest the business whose number prefixes match the old records.
  const legacyPrefixes = new Set(legacy.map((d) => String(d.number || "").replace(/-\d+$/, "")));
  const match = list.value.find((b) => Object.values(b.prefixes || {}).some((p) => p && legacyPrefixes.has(p)));
  legacyOwner.value = list.value.some((b) => b.ownsLegacyRecords) ? "" : match?.id || "";

  upgrades.value = need.map((b) => {
    const mine = presets.filter((p) => p.bizId === b.id);
    const pr = pricing[`pricing_${b.id}`] || {};
    const has = (kind) => mine.some((p) => p.kind === kind);
    const auto = pr.profile === "auto" || has("oilChange") || has("labour");
    const doors = pr.profile === "doors" || has("door");
    const add = {};
    if (!b.slug) add.slug = b.id;
    if (!b.features) {
      add.features = {
        doorPackages: doors,
        perDoorProfitWarning: doors,
        vehicleFields: auto,
        customParts: auto,
        oilChange: auto || has("oilChange"),
        labour: auto || has("labour"),
      };
    }
    if (b.ownsLegacyRecords === undefined) add.ownsLegacyRecords = false;
    // Emails now send with the business's own From address: start from its reply-to.
    if (!b.emailFromAddress && b.replyTo) add.emailFromAddress = b.replyTo;
    return { id: b.id, name: b.name, add, before: b };
  });
}

onMounted(() =>
  run(async () => {
    const e = await getDoc(doc(db, "settings", "email"));
    smtpAccount.value = e.exists() ? e.data().smtpAccount || "" : "";
    await loadAdmins();
    vehicles.value = await loadVehicles();
    await buildUpgrades();
  }).then(loadBackups)
);

function applyUpgrades() {
  const summary = upgrades.value.map((u) => `${u.name}: add ${Object.keys(u.add).join(", ")}`).join("\n");
  const owner = list.value.find((b) => b.id === legacyOwner.value);
  if (!confirm(`Apply these additions?\n\n${summary}${owner ? `\nOld records belong to: ${owner.name}` : ""}`)) return;
  run(async () => {
    const u0 = currentUser();
    for (const u of upgrades.value) {
      const add = { ...u.add };
      if (legacyOwner.value) add.ownsLegacyRecords = u.id === legacyOwner.value;
      const { id, ...before } = u.before;
      // Backup of the record as it was, then add only the missing fields.
      await addDoc(collection(db, "migrations"), {
        kind: "business-settings-v1",
        bizId: id,
        before,
        added: add,
        at: serverTimestamp(),
        atISO: new Date().toISOString(),
        by: u0.email,
      });
      await saveBusiness(id, add);
    }
    await reloadBusinesses();
    await buildUpgrades();
  }, "Business records updated. A copy of each previous record is in the migrations collection.");
}

function editBusiness(b) {
  const base = blankBusiness();
  edit.value = b
    ? {
        ...base,
        ...JSON.parse(JSON.stringify(b)),
        slug: slugOf(b),
        features: { ...base.features, ...(b.features || {}) },
        prefixes: { ...base.prefixes, ...(b.prefixes || {}) },
        numberPad: { ...base.numberPad, ...(b.numberPad || {}) },
        messageTemplates: { ...base.messageTemplates, ...(b.messageTemplates || {}) },
        hstFiling: { ...base.hstFiling, ...(b.hstFiling || {}) },
      }
    : base;
}

function saveBiz() {
  const e = edit.value;
  const slugErr = validateSlug(e.slug, businesses.value, e.id || null);
  if (slugErr) return (error.value = slugErr);
  const fye = String(e.hstFiling?.fiscalYearEnd || "").trim();
  const [fm, fd] = fye.split("-").map(Number);
  if (!/^\d{2}-\d{2}$/.test(fye) || !(fm >= 1 && fm <= 12) || !(fd >= 1 && fd <= new Date(2001, fm, 0).getDate())) {
    return (error.value = "Fiscal year end must be MM-DD, e.g. 12-31.");
  }
  run(async () => {
    const { id, createdAt, updatedAt, ...data } = e;
    if (id) await saveBusiness(id, data);
    else await createBusiness(data, businesses.value);
    // Only one business owns the pre-phase-2 records.
    if (data.ownsLegacyRecords) {
      for (const other of list.value) if (other.id !== (id || data.slug) && other.ownsLegacyRecords) await saveBusiness(other.id, { ownsLegacyRecords: false });
    }
    edit.value = null;
    await reloadBusinesses();
  }, `${e.name} saved.`);
}

function saveSmtp() {
  run(() => setDoc(doc(db, "settings", "email"), { smtpAccount: smtpAccount.value, updatedAt: serverTimestamp(), updatedBy: currentUser().uid }, { merge: true }), "Email account saved.");
}

async function sendTest() {
  const b = businesses.value[edit.value.id];
  testState.value = null;
  const ok = await run(async () => {
    const r = await sendTestEmail(b, testTo.value || OWNER_EMAIL);
    testState.value = { state: "PENDING", error: "", mailId: r.mailId };
  }, `Test email queued as ${b.emailFromName || b.name} <${b.emailFromAddress}>.`);
  if (!ok) return;
  for (let i = 0; i < 10 && ["PENDING", "PROCESSING"].includes(testState.value.state); i++) {
    await new Promise((r) => setTimeout(r, 3000));
    testState.value = { ...(await deliveryState(testState.value.mailId)), mailId: testState.value.mailId };
  }
}

function toggle(a, bizId, on) {
  a.businesses = on ? [...new Set([...a.businesses, bizId])] : a.businesses.filter((x) => x !== bizId);
}

function saveAdmin(a) {
  run(async () => {
    await setDoc(doc(db, "admins", a.id), { allBusinesses: a.allBusinesses, businesses: a.allBusinesses ? [] : a.businesses, updatedAt: serverTimestamp(), updatedBy: currentUser().uid }, { merge: true });
    await loadAdmins();
  }, `${a.id}: access saved.`);
}

function addAdmin() {
  const email = newAdmin.value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return (error.value = "Enter a valid email.");
  run(async () => {
    await setDoc(doc(db, "admins", email), {
      allBusinesses: false,
      businesses: [],
      addedAt: serverTimestamp(),
      addedAtISO: new Date().toISOString(),
      addedBy: currentUser().email,
      updatedBy: currentUser().uid,
    });
    newAdmin.value = "";
    await loadAdmins();
  }, `${email} added. Tick the businesses they can open, then Save.`);
}

function removeAdmin(email) {
  if (!confirm(`Remove admin access for ${email}?`)) return;
  run(async () => {
    await deleteDoc(doc(db, "admins", email));
    await loadAdmins();
  }, `${email} removed.`);
}

function revoke(isDry) {
  if (!isDry && !confirm(`Turn off ${dryRun.value?.withToken ?? "all"} old public file links? This cannot be undone (the files are kept).`)) return;
  run(async () => {
    const fn = httpsCallable(getFunctions(app, "northamerica-northeast2"), "revokePublicLinks", { timeout: 300000 });
    const res = await fn({ dryRun: isDry });
    dryRun.value = res.data;
  });
}

// ---- Backups (functions/backup.js writes the records; owner reads them)
// The server's lock in backups/_state says what is running: { backup, restoreTest: { id, sinceMs, stage } }.
const STALE_MS = 45 * 60 * 1000; // same as the server: a lock older than this was a run that died
const backupList = ref([]);
const backupState = ref({});
const backupsLoaded = ref(false);
const backupRunning = ref(""); // this page is waiting for the server's answer
const backupMsg = ref(null); // { kind: "good" | "bad" | "", text }
const nowMs = ref(Date.now());
const lastBackup = computed(() => backupList.value[0] || {});
const lastGood = computed(() => backupList.value.find((b) => (b.status === "ok" || b.status === "partial") && !b.deletedAtISO) || null);
const lastTest = computed(() => backupState.value.lastRestoreTest || null);
const fresh = (lock) => (lock && nowMs.value - (Number(lock.sinceMs) || 0) < STALE_MS ? lock : null);
const serverBackup = computed(() => fresh(backupState.value.backup));
const serverTest = computed(() => fresh(backupState.value.restoreTest));
// A restore test that died without a result (the server records it at the next run).
const staleTest = computed(() => {
  const t = backupState.value.restoreTest;
  return t && !serverTest.value && !(lastTest.value && lastTest.value.runId === t.id) ? t : null;
});
const backupBusy = computed(() => !!(backupRunning.value || serverBackup.value || serverTest.value));
const isoOf = (ms) => (ms ? new Date(Number(ms)).toISOString() : "");
const when = (isoText) => (isoText ? new Date(isoText).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "—");
const idToIso = (id) => (id ? id.replace(/T(\d\d)-(\d\d)-(\d\d)Z$/, "T$1:$2:$3Z") : "");
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const statusText = (s) => ({ ok: "OK", partial: "Google only", failed: "failed", running: "running…" })[s] || s || "—";
const badgeOf = (s) => ({ ok: "paid", partial: "open", failed: "void", running: "unpaid" })[s] || "";
const copies = (b) =>
  b.status === "running" ? "in progress" : b.status === "failed" ? "none" : `Google ✓ · R2 ${b.r2?.ok ? "✓" : "✗"}`;

async function loadBackups() {
  try {
    const [list, state] = await Promise.all([
      getDocs(query(collection(db, "backups"), orderBy("startedAtISO", "desc"), limit(15))),
      getDoc(doc(db, "backups", "_state")),
    ]);
    backupList.value = list.docs.filter((d) => d.id !== "_state").map((d) => ({ id: d.id, ...d.data() }));
    backupState.value = state.exists() ? state.data() : {};
    nowMs.value = Date.now();
    if (backupMsg.value?.loadError) backupMsg.value = null;
  } catch (e) {
    console.error(e);
    backupMsg.value = { kind: "bad", text: `Backups could not be loaded: ${e.message}`, loadError: true };
  } finally {
    backupsLoaded.value = true;
    schedulePoll();
  }
}

// Refresh every 10 s while anything runs on the server (also after the page is reopened).
let pollTimer = null;
function schedulePoll() {
  clearTimeout(pollTimer);
  if (backupBusy.value) pollTimer = setTimeout(loadBackups, 10000);
}
onUnmounted(() => clearTimeout(pollTimer));

async function callBackup(action, label, done) {
  backupMsg.value = null;
  backupRunning.value = label;
  setTimeout(loadBackups, 3000); // show the server's "running" state
  try {
    const fn = httpsCallable(getFunctions(app, "northamerica-northeast2"), "backupAdmin", { timeout: 1800000 });
    const res = await fn({ action });
    backupMsg.value = done(res.data);
  } catch (e) {
    console.error(e);
    backupRunning.value = "";
    await loadBackups();
    // The phone may drop the connection (screen locked, app switched) while the server keeps working.
    backupMsg.value = backupBusy.value
      ? { kind: "", text: "Still running on the server. This page updates by itself when it finishes." }
      : { kind: "bad", text: e.message };
    return;
  }
  backupRunning.value = "";
  await loadBackups();
}
function backupNow() {
  callBackup("now", "Backing up…", (r) =>
    r.status === "ok"
      ? { kind: "good", text: `Backup finished (${size(r.totalBytes || 0)}), saved in Google Cloud and R2.` }
      : r.status === "partial"
        ? { kind: "bad", text: `Backup saved in Google Cloud, but the R2 copy failed: ${r.r2?.error || "see below"}` }
        : { kind: "bad", text: `Backup failed: ${r.error || "see below"}` }
  );
}
function testRestore() {
  if (!confirm("Run a restore test? The latest backup is loaded into a separate temporary database, checked, then deleted. Live data is not touched.")) return;
  callBackup("restoreTest", "Testing a restore…", (r) =>
    r.ok ? { kind: "good", text: "Restore test passed. Details below." } : { kind: "bad", text: "Restore test FAILED. See the checks below." }
  );
}
</script>
