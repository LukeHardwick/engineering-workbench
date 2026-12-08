import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import test from "node:test";
import type {
  DdsQosProfile,
  HostToWebviewMessage,
  ParsedFomFile,
  ParsedIdlFile,
  ParsedQosFile,
  RxoCompatibilityResult,
  WebviewToHostMessage,
  WorkspaceSimSnapshot,
} from "../../extensions/sim-domain/src/shared/types.js";
import { launchHeadlessBrowser, mountWebview, ROOT_DIR } from "./harness.js";

interface FomParserMod {
  parseHlaFomXml(
    source: string,
    filePath: string,
    knownExternalDataTypes?: ReadonlySet<string>,
  ): ParsedFomFile;
  mergeFomModules(fomFiles: readonly ParsedFomFile[]): {
    objectClasses: WorkspaceSimSnapshot["mergedObjects"];
    interactionClasses: WorkspaceSimSnapshot["mergedInteractions"];
    dataTypes: WorkspaceSimSnapshot["mergedDataTypes"];
  };
}

interface IdlParserMod {
  parseIdl(source: string, filePath: string): ParsedIdlFile;
}

interface QosValidatorMod {
  parseDdsQosXml(source: string, filePath: string): ParsedQosFile;
  checkRxoCompatibility(writer: DdsQosProfile, reader: DdsQosProfile): RxoCompatibilityResult;
}

const { mergeFomModules, parseHlaFomXml } = require(
  path.join(ROOT_DIR, "extensions/sim-domain/dist-test/src/core/fomParser.js"),
) as FomParserMod;
const { parseIdl } = require(
  path.join(ROOT_DIR, "extensions/sim-domain/dist-test/src/core/idlParser.js"),
) as IdlParserMod;
const { checkRxoCompatibility, parseDdsQosXml } = require(
  path.join(ROOT_DIR, "extensions/sim-domain/dist-test/src/core/qosValidator.js"),
) as QosValidatorMod;

function buildSamplesSnapshot(): WorkspaceSimSnapshot {
  const samplesDir = path.join(ROOT_DIR, "extensions/sim-domain/samples");
  const idlPath = path.join(samplesDir, "sim_entities.idl");
  const idlFiles = [parseIdl(fs.readFileSync(idlPath, "utf8"), idlPath)];

  const qosDirs = [path.join(samplesDir, "qos"), path.join(samplesDir, "dds-xml")];
  const qosFiles: ParsedQosFile[] = [];
  for (const dir of qosDirs) {
    for (const file of fs.readdirSync(dir).toSorted()) {
      if (!file.endsWith(".xml")) continue;
      const fullPath = path.join(dir, file);
      qosFiles.push(parseDdsQosXml(fs.readFileSync(fullPath, "utf8"), fullPath));
    }
  }

  const fomDir = path.join(samplesDir, "fom");
  const fomNames = fs.readdirSync(fomDir).filter((f) => f.endsWith(".xml")).toSorted();
  const allFomTypes = new Set<string>();
  for (const name of fomNames) {
    const fullPath = path.join(fomDir, name);
    const initial = parseHlaFomXml(fs.readFileSync(fullPath, "utf8"), fullPath);
    for (const dt of initial.dataTypes) allFomTypes.add(dt.name);
  }
  const fomFiles = fomNames.map((name) => {
    const fullPath = path.join(fomDir, name);
    return parseHlaFomXml(fs.readFileSync(fullPath, "utf8"), fullPath, allFomTypes);
  });

  const merged = mergeFomModules(fomFiles);
  return {
    idlFiles,
    qosFiles,
    fomFiles,
    mergedObjects: merged.objectClasses,
    mergedInteractions: merged.interactionClasses,
    mergedDataTypes: merged.dataTypes,
    initialTab: "fom",
  };
}

test("sim-domain webview renders accurate counts, inheritance, DDS viewers, and RxO verdicts with zero errors", async () => {
  const snapshot = buildSamplesSnapshot();
  const allProfiles = snapshot.qosFiles.flatMap((f) => f.profiles);
  const browser = await launchHeadlessBrowser();

  try {
    const view = await mountWebview<WebviewToHostMessage, HostToWebviewMessage>(browser, {
      jsPath: path.join(ROOT_DIR, "extensions/sim-domain/dist/webview.js"),
      cssPath: path.join(ROOT_DIR, "extensions/sim-domain/dist/webview.css"),
      onMessage: async (msg, post) => {
        if (msg.type === "ready") {
          await post({ type: "snapshot", data: snapshot });
        } else if (msg.type === "checkRxo") {
          const findProfile = (key: string): DdsQosProfile | undefined =>
            allProfiles.find((p) => `${p.filePath}::${p.id}` === key) ??
            allProfiles.find((p) => p.id === key);
          const writer = findProfile(msg.writerProfileId);
          const reader = findProfile(msg.readerProfileId);
          if (writer && reader) {
            await post({ type: "rxoResult", result: checkRxoCompatibility(writer, reader) });
          }
        }
      },
    });

    try {
      const { page } = view;

      // 1. Verify top-level & HLA sub-tab counts on first load
      await page.waitForSelector('button:has-text("HLA RPR-FOM (91)")', { timeout: 5000 });
      assert.ok(await page.locator('button:has-text("DDS IDL & QoS (23)")').isVisible());
      assert.ok(await page.locator('button:has-text("Object Classes (26)")').isVisible());
      assert.ok(await page.locator('button:has-text("Interactions (13)")').isVisible());
      assert.ok(await page.locator('button:has-text("Data Types (52)")').isVisible());

      // 2. Verify cross-module inheritance on UnmannedAerialVehicle
      await page.locator('button.list-item:has-text("UnmannedAerialVehicle")').click();
      await page.waitForSelector(
        '.chain:has-text("HLAobjectRoot → BaseEntity → PhysicalEntity → Platform → Aircraft → UnmannedAerialVehicle")',
      );
      const attrRows = await page.locator(".detail-pane tbody tr").count();
      assert.equal(attrRows, 27, "UAV should display all 27 inherited + own attributes");
      await view.screenshot("sim-domain-hla");

      // 3. Switch to DDS IDL & QoS tab -> QoS Profiles viewer
      await page.locator('button:has-text("DDS IDL & QoS (23)")').click();
      await page.waitForSelector('button:has-text("QoS Profiles (11)")');
      assert.ok(await page.locator('button:has-text("Types & Topics (12)")').isVisible());
      await page.locator('button.list-item:has-text("HighRateEntityState")').click();
      await page.waitForSelector('h2:has-text("TelemetryQosLib::HighRateEntityState")');
      await view.screenshot("sim-domain-dds-qos");

      // Verify Open XML posts reveal message
      await page.locator('button:has-text("Open XML")').click();
      assert.ok(view.sentMessages.some((m) => m.type === "reveal"));

      // 4. Switch to Types & Topics -> verify XML-defined RadarTrack + Topic pill
      await page.locator('button:has-text("Types & Topics (12)")').click();
      await page.locator('button.list-item:has-text("SimXml::RadarTrack")').click();
      await page.waitForSelector('.pill:has-text("Topic: sim/sensors/radar_tracks (domain 42)")');
      await view.screenshot("sim-domain-dds-types");

      // 5. Switch to RxO Checker -> verify live RxO verdict
      await page.locator('button:has-text("RxO Checker")').click();
      await page.locator('button:has-text("Check RxO")').click();
      await page.waitForSelector(".rxo-verdict");
      await view.screenshot("sim-domain-rxo");

      view.assertNoErrors();
    } finally {
      await view.close();
    }
  } finally {
    await browser.close();
  }
});
