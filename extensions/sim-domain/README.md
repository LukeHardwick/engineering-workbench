# Engineering Workbench — DDS & HLA Sim Domain (`team-sim-domain`)

VS Code extension for simulation engineers working with **OMG DDS (RTI Connext / Fast DDS / OpenDDS)** and **HLA IEEE 1516-2010 (Evolved / RPR-FOM)**.

Contributes context-aware views (`DDS IDL & QoS` and `HLA RPR-FOM`) directly into the shared **Engineering Workbench** Activity Bar container (`engineering-workbench`) owned by `lukehardwick.engineering-workbench`, where they sit below the Needs Attention inbox.

> Not yet published to the Marketplace. Build it with `npm run package` and install the `.vsix` if you want to try it.

## Features

### 1. DDS IDL 4.2 Language & Validator (`.idl`)
- Syntax highlighting (`source.idl`), bracket matching, Outline/Breadcrumbs (`DocumentSymbolProvider`), and type hover (`HoverProvider`).
- Live diagnostics for:
  - Unclosed blocks, missing semicolons, duplicate symbols/fields/enumerators
  - Illegal `@key` + `@optional` combinations (OMG DDS-XTypes) and duplicate `@id(n)` values
  - Legacy `//@key` and `#pragma keylist` recognition
  - Unbounded `string` / `sequence<T>` warnings (configurable via `simDomain.idl.warnUnbounded`)
  - Cross-file type resolution across workspace `.idl` files

### 2. DDS QoS XML Validator & RxO Compatibility Checker (`.xml`)
- Supports **RTI Connext** (`<dds><qos_library><qos_profile>`) and **Fast DDS** (`<dds><profiles><data_writer>/<data_reader>`).
- Flags invalid enum kinds, `KEEP_LAST` with `depth <= 0`, `depth > max_samples_per_instance`, `max_samples_per_instance > max_samples`, `deadline < time_based_filter.minimum_separation`, and `TRANSIENT_LOCAL` + `BEST_EFFORT` pitfalls.
- Built-in **RxO (Request vs. Offered) Compatibility Checker** inside the Svelte 5 Inspector Webview to compare any DataWriter profile against any DataReader profile across Reliability, Durability, Deadline, Liveliness, and Ownership.

### 3. HLA IEEE 1516-2010 / RPR-FOM XML Explorer (`.xml`)
- Parses `<objectModel>` FOM modules into full inheritance trees (`HLAobjectRoot → BaseEntity → PhysicalEntity → Platform → Aircraft`) and Interaction hierarchies.
- Validates missing names, duplicate attributes/parameters, invalid `sharing`/`order` values, and unresolved `dataType` references (with IEEE 1516-2010 MIM basic types pre-registered).
- Interactive **Svelte 5 Inspector** (`Sim Domain: Open DDS & HLA Inspector`) to search classes, inspect own vs. inherited attributes/parameters, browse FOM data types, and jump directly to XML definitions.
