<script lang="ts">
  import { onMount } from "svelte";
  import { SearchableSelect, SegmentedControl, type SelectOption } from "@team-ext/ui";
  import type {
    DdsQosProfile,
    FomDataType,
    FomInteractionClass,
    FomObjectClass,
    HostToWebviewMessage,
    IdlSymbol,
    QosDuration,
    RxoCompatibilityResult,
    WebviewToHostMessage,
    WorkspaceSimSnapshot,
  } from "../shared/types.js";

  const vscode = (
    globalThis as unknown as {
      acquireVsCodeApi(): { postMessage(msg: WebviewToHostMessage): void };
    }
  ).acquireVsCodeApi();

  let snapshot = $state<WorkspaceSimSnapshot>({
    idlFiles: [],
    qosFiles: [],
    fomFiles: [],
    mergedObjects: [],
    mergedInteractions: [],
    mergedDataTypes: [],
  });

  let activeTab = $state<"fom" | "dds">("fom");
  let fomKind = $state<"objects" | "interactions" | "datatypes">("objects");
  let ddsKind = $state<"qos" | "idl" | "rxo">("qos");
  let searchQuery = $state("");
  let ddsSearchQuery = $state("");
  let selectedObjKey = $state("");
  let selectedInterKey = $state("");
  let selectedDtKey = $state("");
  let selectedQosKey = $state("");
  let selectedIdlKey = $state("");

  // DDS RxO Checker state
  let writerProfileId = $state("");
  let readerProfileId = $state("");
  let rxoResult = $state<RxoCompatibilityResult | undefined>(undefined);

  function handleHostMessage(event: MessageEvent<HostToWebviewMessage>) {
    const msg = event.data;
    if (msg.type === "snapshot") {
      snapshot = msg.data;
      if (msg.data.initialTab) {
        activeTab = msg.data.initialTab;
      }
      if (
        !selectedObjKey ||
        !msg.data.mergedObjects.some((o) => o.qualifiedName === selectedObjKey)
      ) {
        selectedObjKey = msg.data.mergedObjects[0]?.qualifiedName ?? "";
      }
      if (
        !selectedInterKey ||
        !msg.data.mergedInteractions.some((i) => i.qualifiedName === selectedInterKey)
      ) {
        selectedInterKey = msg.data.mergedInteractions[0]?.qualifiedName ?? "";
      }
      if (!selectedDtKey || !msg.data.mergedDataTypes.some((d) => d.name === selectedDtKey)) {
        selectedDtKey = msg.data.mergedDataTypes[0]?.name ?? "";
      }
      const profileKeys = msg.data.qosFiles.flatMap((f) =>
        f.profiles.map((p) => `${p.filePath}::${p.id}`),
      );
      if (!writerProfileId || !profileKeys.includes(writerProfileId)) {
        writerProfileId = profileKeys[0] ?? "";
        rxoResult = undefined;
      }
      if (!readerProfileId || !profileKeys.includes(readerProfileId)) {
        readerProfileId = profileKeys[1] ?? profileKeys[0] ?? "";
        rxoResult = undefined;
      }
      if (!selectedQosKey || !profileKeys.includes(selectedQosKey)) {
        selectedQosKey = profileKeys[0] ?? "";
      }
      const idlKeys = [
        ...msg.data.idlFiles.flatMap((f) =>
          f.symbols
            .filter((s) => s.kind !== "module")
            .map((s) => `${s.filePath}::${s.qualifiedName}`),
        ),
        ...msg.data.qosFiles.flatMap((f) =>
          f.symbols.map((s) => `${s.filePath}::${s.qualifiedName}`),
        ),
      ];
      if (!selectedIdlKey || !idlKeys.includes(selectedIdlKey)) {
        selectedIdlKey = idlKeys[0] ?? "";
      }
    } else if (msg.type === "rxoResult") {
      rxoResult = msg.result;
    }
  }

  onMount(() => {
    window.addEventListener("message", handleHostMessage);
    vscode.postMessage({ type: "ready" });
    return () => window.removeEventListener("message", handleHostMessage);
  });

  const allObjects = $derived<FomObjectClass[]>([...snapshot.mergedObjects]);
  const allInteractions = $derived<FomInteractionClass[]>([...snapshot.mergedInteractions]);
  const allDataTypes = $derived<FomDataType[]>([...snapshot.mergedDataTypes]);
  const allIdlSymbols = $derived<IdlSymbol[]>([
    ...snapshot.idlFiles.flatMap((f) => f.symbols.filter((s) => s.kind !== "module")),
    ...snapshot.qosFiles.flatMap((f) => f.symbols),
  ]);
  const allXmlTopics = $derived(snapshot.qosFiles.flatMap((f) => f.topics));
  const allQosProfiles = $derived<DdsQosProfile[]>(snapshot.qosFiles.flatMap((f) => f.profiles));

  const queryLower = $derived(searchQuery.trim().toLowerCase());

  const filteredObjects = $derived(
    queryLower
      ? allObjects.filter(
          (o) =>
            o.qualifiedName.toLowerCase().includes(queryLower) ||
            o.allAttributes.some((a) => a.name.toLowerCase().includes(queryLower)),
        )
      : allObjects,
  );

  const filteredInteractions = $derived(
    queryLower
      ? allInteractions.filter(
          (i) =>
            i.qualifiedName.toLowerCase().includes(queryLower) ||
            i.allParameters.some((p) => p.name.toLowerCase().includes(queryLower)),
        )
      : allInteractions,
  );

  const filteredDataTypes = $derived(
    queryLower
      ? allDataTypes.filter((d) => d.name.toLowerCase().includes(queryLower))
      : allDataTypes,
  );

  const selectedObj = $derived(
    allObjects.find((o) => o.qualifiedName === selectedObjKey) ?? filteredObjects[0],
  );
  const selectedInter = $derived(
    allInteractions.find((i) => i.qualifiedName === selectedInterKey) ?? filteredInteractions[0],
  );
  const selectedDt = $derived(
    allDataTypes.find((d) => d.name === selectedDtKey) ?? filteredDataTypes[0],
  );

  const qosProfileOptions = $derived<SelectOption[]>(
    allQosProfiles.map((p) => ({
      value: `${p.filePath}::${p.id}`,
      label: p.id,
      description: p.dialect.toUpperCase(),
    })),
  );

  const ddsQueryLower = $derived(ddsSearchQuery.trim().toLowerCase());

  const filteredQosProfiles = $derived(
    ddsQueryLower
      ? allQosProfiles.filter(
          (p) =>
            p.id.toLowerCase().includes(ddsQueryLower) ||
            p.dialect.toLowerCase().includes(ddsQueryLower) ||
            (p.dataWriter?.reliability?.toLowerCase().includes(ddsQueryLower) ?? false) ||
            (p.dataReader?.reliability?.toLowerCase().includes(ddsQueryLower) ?? false),
        )
      : allQosProfiles,
  );

  const filteredIdlSymbols = $derived(
    ddsQueryLower
      ? allIdlSymbols.filter(
          (s) =>
            s.qualifiedName.toLowerCase().includes(ddsQueryLower) ||
            s.kind.toLowerCase().includes(ddsQueryLower) ||
            s.fields.some((f) => f.name.toLowerCase().includes(ddsQueryLower)),
        )
      : allIdlSymbols,
  );

  const selectedQos = $derived(
    allQosProfiles.find((p) => `${p.filePath}::${p.id}` === selectedQosKey) ??
      filteredQosProfiles[0],
  );

  const selectedIdl = $derived(
    allIdlSymbols.find((s) => `${s.filePath}::${s.qualifiedName}` === selectedIdlKey) ??
      filteredIdlSymbols[0],
  );

  function fmtDuration(d?: QosDuration): string {
    if (!d) return "—";
    if (d.sec === "INFINITE") return "INFINITE";
    if (d.nanosec === 0) return `${d.sec}s`;
    return `${d.sec}s ${Math.round(d.nanosec / 1_000_000)}ms`;
  }

  function fmtLimit(n?: number): string {
    if (n === undefined) return "—";
    return n < 0 ? "UNLIMITED" : String(n);
  }

  function reveal(filePath: string, line: number, column = 0) {
    vscode.postMessage({ type: "reveal", filePath, line, column });
  }

  function runRxoCheck() {
    if (!writerProfileId || !readerProfileId) return;
    vscode.postMessage({ type: "checkRxo", writerProfileId, readerProfileId });
  }
</script>

<main class="shell">
  <header class="topbar">
    <div class="title-block">
      <h1>DDS &amp; HLA Sim Inspector</h1>
      <span class="subtitle">
        {snapshot.fomFiles.length} FOM · {snapshot.idlFiles.length} IDL · {snapshot.qosFiles.length} DDS XML · {allQosProfiles.length} QoS profiles
      </span>
    </div>
    <div class="controls">
      <SegmentedControl
        value={activeTab}
        ariaLabel="Inspector section"
        options={[
          {
            value: "fom",
            label: `HLA RPR-FOM (${allObjects.length + allInteractions.length + allDataTypes.length})`,
          },
          {
            value: "dds",
            label: `DDS IDL & QoS (${allIdlSymbols.length + allQosProfiles.length})`,
          },
        ]}
        onChange={(v) => {
          activeTab = v === "dds" ? "dds" : "fom";
        }}
      />
      <button class="btn-secondary" onclick={() => vscode.postMessage({ type: "refresh" })}>
        Refresh
      </button>
    </div>
  </header>

  {#if activeTab === "fom"}
    <section class="fom-toolbar">
      <SegmentedControl
        value={fomKind}
        ariaLabel="FOM element kind"
        options={[
          { value: "objects", label: `Object Classes (${allObjects.length})` },
          { value: "interactions", label: `Interactions (${allInteractions.length})` },
          { value: "datatypes", label: `Data Types (${allDataTypes.length})` },
        ]}
        onChange={(v) => {
          fomKind = v === "interactions" || v === "datatypes" ? v : "objects";
        }}
      />
      <input
        class="search-input"
        type="search"
        placeholder="Filter classes, attributes, parameters, or data types…"
        bind:value={searchQuery}
      />
    </section>

    {#if snapshot.fomFiles.length === 0}
      <div class="empty-state">
        No HLA IEEE 1516-2010 / RPR-FOM XML files (<code>&lt;objectModel&gt;</code>) found in the workspace.
      </div>
    {:else}
      <div class="split-pane">
        <aside class="list-pane">
          {#if fomKind === "objects"}
            {#each filteredObjects as obj (obj.qualifiedName)}
              <button
                class="list-item"
                class:active={selectedObj?.qualifiedName === obj.qualifiedName}
                onclick={() => (selectedObjKey = obj.qualifiedName)}
              >
                <span class="item-name">{obj.name}</span>
                <span class="item-meta">{obj.allAttributes.length} attrs</span>
              </button>
            {/each}
          {:else if fomKind === "interactions"}
            {#each filteredInteractions as inter (inter.qualifiedName)}
              <button
                class="list-item"
                class:active={selectedInter?.qualifiedName === inter.qualifiedName}
                onclick={() => (selectedInterKey = inter.qualifiedName)}
              >
                <span class="item-name">{inter.name}</span>
                <span class="item-meta">{inter.allParameters.length} params</span>
              </button>
            {/each}
          {:else}
            {#each filteredDataTypes as dt (dt.name)}
              <button
                class="list-item"
                class:active={selectedDt?.name === dt.name}
                onclick={() => (selectedDtKey = dt.name)}
              >
                <span class="item-name">{dt.name}</span>
                <span class="item-meta">{dt.category}</span>
              </button>
            {/each}
          {/if}
        </aside>

        <section class="detail-pane">
          {#if fomKind === "objects" && selectedObj}
            <div class="detail-header">
              <div>
                <h2>{selectedObj.name}</h2>
                <div class="chain">{selectedObj.qualifiedName.replaceAll(".", " → ")}</div>
              </div>
              <button class="btn-secondary" onclick={() => reveal(selectedObj.filePath, selectedObj.line)}>
                Open XML
              </button>
            </div>
            {#if selectedObj.semantics}
              <p class="semantics">{selectedObj.semantics}</p>
            {/if}
            <table>
              <thead>
                <tr>
                  <th>Attribute</th>
                  <th>Data Type</th>
                  <th>Declared In</th>
                  <th>Sharing</th>
                  <th>Transport / Order</th>
                </tr>
              </thead>
              <tbody>
                {#each selectedObj.allAttributes as attr, idx (`${attr.declaredIn}.${attr.name}:${idx}`)}
                  <tr class:inherited={attr.declaredIn !== selectedObj.name}>
                    <td>
                      <strong>{attr.name}</strong>
                      {#if attr.semantics}
                        <div class="cell-sub">{attr.semantics}</div>
                      {/if}
                    </td>
                    <td><code>{attr.dataType}</code></td>
                    <td>{attr.declaredIn}</td>
                    <td>{attr.sharing ?? "—"}</td>
                    <td>{attr.transportation ?? "—"} / {attr.order ?? "—"}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {:else if fomKind === "interactions" && selectedInter}
            <div class="detail-header">
              <div>
                <h2>{selectedInter.name}</h2>
                <div class="chain">{selectedInter.qualifiedName.replaceAll(".", " → ")}</div>
              </div>
              <button class="btn-secondary" onclick={() => reveal(selectedInter.filePath, selectedInter.line)}>
                Open XML
              </button>
            </div>
            {#if selectedInter.semantics}
              <p class="semantics">{selectedInter.semantics}</p>
            {/if}
            <div class="meta-pills">
              {#if selectedInter.sharing}<span class="pill">Sharing: {selectedInter.sharing}</span>{/if}
              {#if selectedInter.transportation}<span class="pill">Transport: {selectedInter.transportation}</span>{/if}
              {#if selectedInter.order}<span class="pill">Order: {selectedInter.order}</span>{/if}
            </div>
            <table>
              <thead>
                <tr>
                  <th>Parameter</th>
                  <th>Data Type</th>
                  <th>Declared In</th>
                </tr>
              </thead>
              <tbody>
                {#each selectedInter.allParameters as p, idx (`${p.declaredIn}.${p.name}:${idx}`)}
                  <tr class:inherited={p.declaredIn !== selectedInter.name}>
                    <td>
                      <strong>{p.name}</strong>
                      {#if p.semantics}
                        <div class="cell-sub">{p.semantics}</div>
                      {/if}
                    </td>
                    <td><code>{p.dataType}</code></td>
                    <td>{p.declaredIn}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {:else if fomKind === "datatypes" && selectedDt}
            <div class="detail-header">
              <div>
                <h2>{selectedDt.name}</h2>
                <div class="chain">
                  {selectedDt.category}
                  {#if selectedDt.representation} · {selectedDt.representation}{/if}
                  {#if selectedDt.cardinality} · cardinality: {selectedDt.cardinality}{/if}
                  {#if selectedDt.units} · units: {selectedDt.units}{/if}
                </div>
              </div>
              <button class="btn-secondary" onclick={() => reveal(selectedDt.filePath, selectedDt.line)}>
                Open XML
              </button>
            </div>
            {#if selectedDt.semantics}
              <p class="semantics">{selectedDt.semantics}</p>
            {/if}
            {#if selectedDt.fields.length > 0}
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type / Value</th>
                    <th>Semantics</th>
                  </tr>
                </thead>
                <tbody>
                  {#each selectedDt.fields as f, idx (`${f.name}:${idx}`)}
                    <tr>
                      <td><strong>{f.name}</strong></td>
                      <td><code>{f.dataType ?? f.value ?? "—"}</code></td>
                      <td>{f.semantics ?? "—"}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}
          {/if}
        </section>
      </div>
    {/if}
  {:else}
    <section class="fom-toolbar">
      <SegmentedControl
        value={ddsKind}
        ariaLabel="DDS element kind"
        options={[
          { value: "qos", label: `QoS Profiles (${allQosProfiles.length})` },
          { value: "idl", label: `Types & Topics (${allIdlSymbols.length})` },
          { value: "rxo", label: "RxO Checker" },
        ]}
        onChange={(v) => {
          ddsKind = v === "idl" || v === "rxo" ? v : "qos";
        }}
      />
      {#if ddsKind !== "rxo"}
        <input
          class="search-input"
          type="search"
          placeholder="Filter QoS profiles, IDL types, or members…"
          bind:value={ddsSearchQuery}
        />
      {/if}
    </section>

    {#if ddsKind === "rxo"}
      <section class="dds-section">
        <div class="card">
          <h2>DDS QoS RxO Compatibility Checker (Writer vs. Reader)</h2>
          {#if allQosProfiles.length === 0}
            <p class="muted">No DDS QoS XML profiles (<code>&lt;dds&gt;</code>) found in the workspace.</p>
          {:else}
            <div class="rxo-grid">
              <label>
                <span class="field-label">DataWriter Profile (Offered)</span>
                <SearchableSelect
                  options={qosProfileOptions}
                  value={writerProfileId}
                  ariaLabel="DataWriter Profile"
                  onChange={(v) => (writerProfileId = v)}
                />
              </label>
              <label>
                <span class="field-label">DataReader Profile (Requested)</span>
                <SearchableSelect
                  options={qosProfileOptions}
                  value={readerProfileId}
                  ariaLabel="DataReader Profile"
                  onChange={(v) => (readerProfileId = v)}
                />
              </label>
              <div class="rxo-action">
                <button class="btn-primary" onclick={runRxoCheck}>Check RxO</button>
              </div>
            </div>

            {#if rxoResult}
              <div class="rxo-verdict" class:ok={rxoResult.compatible} class:bad={!rxoResult.compatible}>
                <strong>
                  {rxoResult.compatible ? "Compatible (RxO Matched)" : `Incompatible (${rxoResult.mismatches.length} mismatch${rxoResult.mismatches.length === 1 ? "" : "es"})`}
                </strong>
                {#if rxoResult.mismatches.length > 0}
                  <ul>
                    {#each rxoResult.mismatches as m (m.policy)}
                      <li>
                        <strong>{m.policy}:</strong> Offered <code>{m.offered}</code> vs Requested <code>{m.requested}</code> — {m.reason}
                      </li>
                    {/each}
                  </ul>
                {/if}
                {#if rxoResult.warnings.length > 0}
                  <div class="rxo-warnings">
                    {#each rxoResult.warnings as w (w)}
                      <div>Note: {w}</div>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
          {/if}
        </div>
      </section>
    {:else if ddsKind === "qos"}
      {#if allQosProfiles.length === 0}
        <div class="empty-state">
          No DDS QoS XML profiles (<code>&lt;dds&gt;</code>) found in the workspace.
        </div>
      {:else}
        <div class="split-pane">
          <aside class="list-pane">
            {#each filteredQosProfiles as prof, idx (`${prof.filePath}::${prof.id}:${idx}`)}
              <button
                class="list-item"
                class:active={selectedQos && `${selectedQos.filePath}::${selectedQos.id}` === `${prof.filePath}::${prof.id}`}
                onclick={() => (selectedQosKey = `${prof.filePath}::${prof.id}`)}
              >
                <span class="item-name">{prof.name}</span>
                <span class="item-meta">{prof.dialect.toUpperCase()}</span>
              </button>
            {/each}
          </aside>

          <section class="detail-pane">
            {#if selectedQos}
              <div class="detail-header">
                <div>
                  <h2>
                    {selectedQos.id}
                    {#if selectedQos.isDefault}<span class="pill topic">default</span>{/if}
                  </h2>
                  <div class="chain">
                    {selectedQos.dialect.toUpperCase()}
                    {#if selectedQos.library} · Library: {selectedQos.library}{/if}
                  </div>
                </div>
                <div class="controls">
                  <button
                    class="btn-secondary"
                    onclick={() => {
                      writerProfileId = `${selectedQos.filePath}::${selectedQos.id}`;
                      ddsKind = "rxo";
                    }}
                  >
                    Test RxO
                  </button>
                  <button class="btn-secondary" onclick={() => reveal(selectedQos.filePath, selectedQos.line)}>
                    Open XML
                  </button>
                </div>
              </div>

              <table>
                <thead>
                  <tr>
                    <th>QoS Policy</th>
                    <th>DataWriter (Offered)</th>
                    <th>DataReader (Requested)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>Reliability</strong></td>
                    <td><code>{selectedQos.dataWriter?.reliability ?? "—"}</code></td>
                    <td><code>{selectedQos.dataReader?.reliability ?? "—"}</code></td>
                  </tr>
                  <tr>
                    <td><strong>Durability</strong></td>
                    <td><code>{selectedQos.dataWriter?.durability ?? "—"}</code></td>
                    <td><code>{selectedQos.dataReader?.durability ?? "—"}</code></td>
                  </tr>
                  <tr>
                    <td><strong>History</strong></td>
                    <td>
                      <code>
                        {selectedQos.dataWriter?.historyKind ?? "—"}
                        {selectedQos.dataWriter?.historyDepth !== undefined ? ` (depth=${selectedQos.dataWriter.historyDepth})` : ""}
                      </code>
                    </td>
                    <td>
                      <code>
                        {selectedQos.dataReader?.historyKind ?? "—"}
                        {selectedQos.dataReader?.historyDepth !== undefined ? ` (depth=${selectedQos.dataReader.historyDepth})` : ""}
                      </code>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>Resource Limits</strong></td>
                    <td>
                      <code>
                        samples={fmtLimit(selectedQos.dataWriter?.maxSamples)},
                        instances={fmtLimit(selectedQos.dataWriter?.maxInstances)},
                        per_inst={fmtLimit(selectedQos.dataWriter?.maxSamplesPerInstance)}
                      </code>
                    </td>
                    <td>
                      <code>
                        samples={fmtLimit(selectedQos.dataReader?.maxSamples)},
                        instances={fmtLimit(selectedQos.dataReader?.maxInstances)},
                        per_inst={fmtLimit(selectedQos.dataReader?.maxSamplesPerInstance)}
                      </code>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>Deadline Period</strong></td>
                    <td><code>{fmtDuration(selectedQos.dataWriter?.deadlinePeriod)}</code></td>
                    <td><code>{fmtDuration(selectedQos.dataReader?.deadlinePeriod)}</code></td>
                  </tr>
                  <tr>
                    <td><strong>Time-Based Filter</strong></td>
                    <td><code>—</code></td>
                    <td><code>{fmtDuration(selectedQos.dataReader?.timeBasedFilterMinSep)}</code></td>
                  </tr>
                  <tr>
                    <td><strong>Liveliness</strong></td>
                    <td>
                      <code>
                        {selectedQos.dataWriter?.livelinessKind ?? "—"}
                        {selectedQos.dataWriter?.livelinessLeaseDuration ? ` (${fmtDuration(selectedQos.dataWriter.livelinessLeaseDuration)})` : ""}
                      </code>
                    </td>
                    <td>
                      <code>
                        {selectedQos.dataReader?.livelinessKind ?? "—"}
                        {selectedQos.dataReader?.livelinessLeaseDuration ? ` (${fmtDuration(selectedQos.dataReader.livelinessLeaseDuration)})` : ""}
                      </code>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>Ownership</strong></td>
                    <td><code>{selectedQos.dataWriter?.ownershipKind ?? "—"}</code></td>
                    <td><code>{selectedQos.dataReader?.ownershipKind ?? "—"}</code></td>
                  </tr>
                </tbody>
              </table>
            {/if}
          </section>
        </div>
      {/if}
    {:else}
      {#if allIdlSymbols.length === 0}
        <div class="empty-state">
          No <code>.idl</code> files found in the workspace.
        </div>
      {:else}
        <div class="split-pane">
          <aside class="list-pane">
            {#each filteredIdlSymbols as sym, idx (`${sym.filePath}::${sym.qualifiedName}:${idx}`)}
              <button
                class="list-item"
                class:active={selectedIdl && `${selectedIdl.filePath}::${selectedIdl.qualifiedName}` === `${sym.filePath}::${sym.qualifiedName}`}
                onclick={() => (selectedIdlKey = `${sym.filePath}::${sym.qualifiedName}`)}
              >
                <span class="item-name">{sym.qualifiedName}</span>
                <span class="item-meta">{sym.isTopic ? "@topic" : sym.kind}</span>
              </button>
            {/each}
          </aside>

          <section class="detail-pane">
            {#if selectedIdl}
              <div class="detail-header">
                <div>
                  <h2>
                    {selectedIdl.qualifiedName}
                    {#if selectedIdl.isTopic}<span class="pill topic">@topic</span>{/if}
                    {#if selectedIdl.isNested}<span class="pill">@nested</span>{/if}
                  </h2>
                  <div class="chain">
                    {selectedIdl.kind}
                    {#if selectedIdl.baseType} : {selectedIdl.baseType}{/if}
                    {#if selectedIdl.targetType} → {selectedIdl.targetType}{/if}
                  </div>
                </div>
                <button
                  class="btn-secondary"
                  onclick={() => reveal(selectedIdl.filePath, selectedIdl.line, selectedIdl.column)}
                >
                  Open {selectedIdl.filePath.endsWith(".xml") ? "XML" : "IDL"}
                </button>
              </div>

              {#if allXmlTopics.some((t) => t.typeRef === selectedIdl.qualifiedName || t.typeRef === selectedIdl.name)}
                <div class="meta-pills">
                  {#each allXmlTopics.filter((t) => t.typeRef === selectedIdl.qualifiedName || t.typeRef === selectedIdl.name) as topic, idx (`${topic.name}:${idx}`)}
                    <span class="pill topic">
                      Topic: {topic.name}{topic.domainId !== undefined ? ` (domain ${topic.domainId})` : ""}
                    </span>
                  {/each}
                </div>
              {/if}

              {#if selectedIdl.fields.length > 0}
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Type</th>
                      <th>@id</th>
                      <th>Modifiers</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each selectedIdl.fields as f, idx (`${f.name}:${idx}`)}
                      <tr>
                        <td><strong>{f.name}</strong></td>
                        <td><code>{f.type}</code></td>
                        <td><code>{f.memberId ?? "—"}</code></td>
                        <td>
                          {#if f.isKey}<span class="pill topic">@key</span>{/if}
                          {#if f.isOptional}<span class="pill">@optional</span>{/if}
                          {#if !f.isKey && !f.isOptional}—{/if}
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              {:else if selectedIdl.enumerators.length > 0}
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Enumerator</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each selectedIdl.enumerators as e, idx (`${e}:${idx}`)}
                      <tr>
                        <td><code>{idx}</code></td>
                        <td><strong>{e}</strong></td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              {/if}
            {/if}
          </section>
        </div>
      {/if}
    {/if}
  {/if}
</main>

<style>
  :global(body) {
    margin: 0;
    padding: 0;
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
  }

  .shell {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .topbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--vscode-widget-border);
    padding-bottom: 12px;
  }

  .title-block h1 {
    margin: 0;
    font-size: 1.25rem;
  }

  .subtitle {
    font-size: 0.85em;
    color: var(--vscode-descriptionForeground);
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .fom-toolbar {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .search-input {
    flex: 1;
    min-width: 220px;
    padding: 6px 10px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border));
    border-radius: 4px;
  }

  .split-pane {
    display: grid;
    grid-template-columns: 260px 1fr;
    gap: 14px;
    min-height: 440px;
  }

  .list-pane {
    border: 1px solid var(--vscode-widget-border);
    border-radius: 4px;
    overflow-y: auto;
    max-height: 70vh;
    display: flex;
    flex-direction: column;
  }

  .list-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border: none;
    border-bottom: 1px solid var(--vscode-widget-border);
    background: transparent;
    color: var(--vscode-foreground);
    text-align: left;
    cursor: pointer;
  }

  .list-item:hover {
    background: var(--vscode-list-hoverBackground);
  }

  .list-item.active {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground);
  }

  .item-meta {
    font-size: 0.8em;
    opacity: 0.75;
    white-space: nowrap;
  }

  .detail-pane {
    border: 1px solid var(--vscode-widget-border);
    border-radius: 4px;
    padding: 14px;
    overflow-x: auto;
  }

  .detail-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 8px;
  }

  .detail-header h2 {
    margin: 0;
    font-size: 1.15rem;
  }

  .chain {
    font-size: 0.85em;
    color: var(--vscode-descriptionForeground);
    margin-top: 2px;
  }

  .semantics {
    margin: 6px 0 12px;
    color: var(--vscode-descriptionForeground);
  }

  .meta-pills {
    display: flex;
    gap: 6px;
    margin-bottom: 10px;
    flex-wrap: wrap;
  }

  .pill {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 10px;
    font-size: 0.78em;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    margin-left: 4px;
  }

  .pill.topic {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.92em;
  }

  th,
  td {
    text-align: left;
    padding: 6px 8px;
    border-bottom: 1px solid var(--vscode-widget-border);
    vertical-align: top;
  }

  th {
    color: var(--vscode-descriptionForeground);
    font-weight: 600;
  }

  tr.inherited {
    opacity: 0.82;
  }

  .cell-sub {
    font-size: 0.82em;
    color: var(--vscode-descriptionForeground);
    margin-top: 2px;
  }

  .dds-section {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .card {
    border: 1px solid var(--vscode-widget-border);
    border-radius: 4px;
    padding: 14px;
  }

  .card h2 {
    margin: 0 0 10px;
    font-size: 1.05rem;
  }

  .rxo-grid {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 10px;
    align-items: end;
  }

  .field-label {
    display: block;
    font-size: 0.85em;
    color: var(--vscode-descriptionForeground);
    margin-bottom: 4px;
  }

  .rxo-verdict {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: 4px;
    border: 1px solid var(--vscode-widget-border);
  }

  .rxo-verdict.ok {
    border-color: var(--vscode-testing-iconPassed, #2ea043);
  }

  .rxo-verdict.bad {
    border-color: var(--vscode-testing-iconFailed, #f85149);
  }

  .rxo-warnings {
    margin-top: 6px;
    font-size: 0.85em;
    color: var(--vscode-descriptionForeground);
  }

  .btn-primary {
    padding: 6px 14px;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }

  .btn-secondary {
    padding: 5px 10px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }

  .empty-state,
  .muted {
    color: var(--vscode-descriptionForeground);
    padding: 12px 0;
  }
</style>
