import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import test from "node:test";
import { mergeFomModules, parseHlaFomXml } from "../src/core/fomParser.js";
import { parseIdl } from "../src/core/idlParser.js";
import { checkRxoCompatibility, parseDdsQosXml } from "../src/core/qosValidator.js";

test("parseIdl parses modules, structs, enums, @topic, @key, and legacy pragmas cleanly", () => {
  const idl = `
module Sim {
  enum ForceId {
    FRIENDLY,
    OPPOSING
  };

  @nested
  struct Vec3 {
    double x;
    double y;
    double z;
  };

  @topic
  struct EntityState {
    @key
    @id(1)
    uint32 entity_id;
    @id(2)
    ForceId force;
    @id(3)
    Vec3 pos;
    @id(4)
    string<32> callsign;
  };
};
`;
  const parsed = parseIdl(idl, "/sim/entity.idl");
  assert.equal(parsed.diagnostics.length, 0);
  const entity = parsed.symbols.find((s) => s.qualifiedName === "Sim::EntityState");
  assert.ok(entity);
  assert.equal(entity.isTopic, true);
  assert.equal(entity.fields.length, 4);
  assert.equal(entity.fields[0]?.isKey, true);
  assert.equal(entity.fields[0]?.memberId, 1);
});

test("parseIdl detects @key + @optional, duplicate @id, unbounded types, and unknown types", () => {
  const idl = `
struct BrokenTopic {
  @key
  @optional
  @id(1)
  long id;
  @id(1)
  string unbounded_name;
  sequence<MissingType> items;
};
`;
  const parsed = parseIdl(idl, "/sim/broken.idl", { warnUnbounded: true });
  const codes = new Set(parsed.diagnostics.map((d) => d.code));
  assert.ok(codes.has("idl.keyCannotBeOptional"));
  assert.ok(codes.has("idl.duplicateMemberId"));
  assert.ok(codes.has("idl.unboundedType"));
  assert.ok(codes.has("idl.unknownType"));
});

test("parseDdsQosXml validates RTI & Fast DDS profiles and flags resource/durability errors", () => {
  const xml = `<?xml version="1.0"?>
<dds>
  <qos_library name="Lib">
    <qos_profile name="BadProfile">
      <datawriter_qos>
        <reliability><kind>BEST_EFFORT_RELIABILITY_QOS</kind></reliability>
        <durability><kind>TRANSIENT_LOCAL_DURABILITY_QOS</kind></durability>
        <history><kind>KEEP_LAST_HISTORY_QOS</kind><depth>20</depth></history>
        <resource_limits>
          <max_samples>10</max_samples>
          <max_samples_per_instance>15</max_samples_per_instance>
        </resource_limits>
      </datawriter_qos>
      <datareader_qos>
        <reliability><kind>RELIABLE_RELIABILITY_QOS</kind></reliability>
        <deadline><period><sec>1</sec><nanosec>0</nanosec></period></deadline>
        <time_based_filter><minimum_separation><sec>2</sec><nanosec>0</nanosec></minimum_separation></time_based_filter>
      </datareader_qos>
    </qos_profile>
  </qos_library>
</dds>`;

  const parsed = parseDdsQosXml(xml, "/sim/qos.xml");
  assert.equal(parsed.isDdsQos, true);
  assert.equal(parsed.profiles.length, 1);
  const codes = new Set(parsed.diagnostics.map((d) => d.code));
  assert.ok(codes.has("qos.durabilityWithBestEffort"));
  assert.ok(codes.has("qos.resourceLimitsInconsistent"));
  assert.ok(codes.has("qos.depthExceedsResourceLimits"));
  assert.ok(codes.has("qos.deadlineLessThanFilter"));
  assert.ok(codes.has("qos.rxoMismatch"));
});

test("checkRxoCompatibility catches Reliability, Durability, Deadline, and Ownership mismatches", () => {
  const xml = `<?xml version="1.0"?>
<dds>
  <qos_library name="Sim">
    <qos_profile name="FastWriter">
      <datawriter_qos>
        <reliability><kind>BEST_EFFORT_RELIABILITY_QOS</kind></reliability>
        <durability><kind>VOLATILE_DURABILITY_QOS</kind></durability>
        <deadline><period><sec>2</sec><nanosec>0</nanosec></period></deadline>
        <ownership><kind>SHARED_OWNERSHIP_QOS</kind></ownership>
      </datawriter_qos>
    </qos_profile>
    <qos_profile name="StrictReader">
      <datareader_qos>
        <reliability><kind>RELIABLE_RELIABILITY_QOS</kind></reliability>
        <durability><kind>TRANSIENT_LOCAL_DURABILITY_QOS</kind></durability>
        <deadline><period><sec>1</sec><nanosec>0</nanosec></period></deadline>
        <ownership><kind>EXCLUSIVE_OWNERSHIP_QOS</kind></ownership>
      </datareader_qos>
    </qos_profile>
  </qos_library>
</dds>`;

  const parsed = parseDdsQosXml(xml, "/sim/rxo.xml");
  const writer = parsed.profiles[0]!;
  const reader = parsed.profiles[1]!;
  const res = checkRxoCompatibility(writer, reader);
  assert.equal(res.compatible, false);
  assert.equal(res.mismatches.length, 4);
});

test("parseHlaFomXml builds inheritance trees and validates dataType references", () => {
  const fom = `<?xml version="1.0"?>
<objectModel>
  <modelIdentification>
    <name>TestRPR</name>
    <version>2.0</version>
  </modelIdentification>
  <objects>
    <objectClass>
      <name>HLAobjectRoot</name>
      <objectClass>
        <name>BaseEntity</name>
        <attribute>
          <name>EntityId</name>
          <dataType>EntityIdStruct</dataType>
          <sharing>PublishSubscribe</sharing>
        </attribute>
        <objectClass>
          <name>Aircraft</name>
          <attribute>
            <name>Afterburner</name>
            <dataType>HLAboolean</dataType>
            <sharing>PublishSubscribe</sharing>
          </attribute>
          <attribute>
            <name>UnknownField</name>
            <dataType>MissingFomType</dataType>
          </attribute>
        </objectClass>
      </objectClass>
    </objectClass>
  </objects>
  <interactions>
    <interactionClass>
      <name>HLAinteractionRoot</name>
      <interactionClass>
        <name>WeaponFire</name>
        <parameter>
          <name>FiringEntity</name>
          <dataType>EntityIdStruct</dataType>
        </parameter>
      </interactionClass>
    </interactionClass>
  </interactions>
  <dataTypes>
    <fixedRecordDataTypes>
      <fixedRecordData>
        <name>EntityIdStruct</name>
        <field><name>Site</name><dataType>HLAinteger16BE</dataType></field>
      </fixedRecordData>
    </fixedRecordDataTypes>
  </dataTypes>
</objectModel>`;

  const parsed = parseHlaFomXml(fom, "/sim/rpr.xml");
  assert.equal(parsed.isHlaFom, true);
  assert.equal(parsed.modelName, "TestRPR");
  const aircraft = parsed.flatObjectClasses.find((c) => c.name === "Aircraft");
  assert.ok(aircraft);
  assert.equal(aircraft.qualifiedName, "HLAobjectRoot.BaseEntity.Aircraft");
  assert.equal(aircraft.ownAttributes.length, 2);
  assert.equal(aircraft.allAttributes.length, 3); // 1 inherited + 2 own
  assert.equal(parsed.diagnostics.length, 1);
  assert.equal(parsed.diagnostics[0]?.code, "fom.unknownDataType");
});

test("multi-module RPR-FOM 2.0 sample suite resolves cross-module types with zero errors on clean modules", () => {
  const fomDir = path.resolve(__dirname, "../../samples/fom");
  const cleanFiles = [
    "RPR-Foundation_v2.0.xml",
    "RPR-Physical_v2.0.xml",
    "RPR-Warfare_v2.0.xml",
  ];
  const allDataTypes = new Set<string>();
  const rawContents = cleanFiles.map((name) => ({
    name,
    fullPath: path.join(fomDir, name),
    content: fs.readFileSync(path.join(fomDir, name), "utf8"),
  }));

  for (const item of rawContents) {
    const initial = parseHlaFomXml(item.content, item.fullPath);
    for (const dt of initial.dataTypes) allDataTypes.add(dt.name);
  }

  let totalObjects = 0;
  let totalInteractions = 0;
  for (const item of rawContents) {
    const parsed = parseHlaFomXml(item.content, item.fullPath, allDataTypes);
    assert.equal(parsed.isHlaFom, true, `${item.name} should parse as HLA FOM`);
    assert.deepEqual(parsed.diagnostics, [], `${item.name} should have 0 diagnostics`);
    totalObjects += parsed.flatObjectClasses.length;
    totalInteractions += parsed.flatInteractionClasses.length;
  }
  assert.ok(totalObjects >= 20, `expected >= 20 object classes, got ${totalObjects}`);
  assert.ok(totalInteractions >= 10, `expected >= 10 interaction classes, got ${totalInteractions}`);

  // Verify intentional diagnostics test FOM catches all 3 issues
  const diagPath = path.join(fomDir, "RPR-CustomExtension_Test.xml");
  const diagParsed = parseHlaFomXml(fs.readFileSync(diagPath, "utf8"), diagPath, allDataTypes);
  const codes = new Set(diagParsed.diagnostics.map((d) => d.code));
  assert.ok(codes.has("fom.invalidSharing"));
  assert.ok(codes.has("fom.duplicateAttribute"));
  assert.ok(codes.has("fom.unknownDataType"));

  // Verify mergeFomModules deduplicates classes and computes cross-module inheritance
  const allParsed = [
    ...rawContents.map((item) => parseHlaFomXml(item.content, item.fullPath, allDataTypes)),
    diagParsed,
  ];
  const merged = mergeFomModules(allParsed);
  const uniqueNames = new Set(merged.objectClasses.map((o) => o.qualifiedName));
  assert.equal(uniqueNames.size, merged.objectClasses.length);
  const uav = merged.objectClasses.find((o) => o.name === "UnmannedAerialVehicle");
  assert.ok(uav);
  // Inherits from BaseEntity (5) + PhysicalEntity (9) + Platform (8) + Aircraft (2) + own (3) = 27
  assert.ok(uav.allAttributes.length >= 25, `expected >= 25 merged attrs on UAV, got ${uav.allAttributes.length}`);
});

test("multi-file RTI and Fast DDS QoS sample suite validates cleanly and catches intentional errors", () => {
  const qosDir = path.resolve(__dirname, "../../samples/qos");
  const cleanFiles = [
    "rti_telemetry_qos.xml",
    "rti_command_control_qos.xml",
    "fastdds_sim_profiles.xml",
  ];

  let totalProfiles = 0;
  for (const name of cleanFiles) {
    const fullPath = path.join(qosDir, name);
    const parsed = parseDdsQosXml(fs.readFileSync(fullPath, "utf8"), fullPath);
    assert.equal(parsed.isDdsQos, true, `${name} should parse as DDS QoS`);
    assert.deepEqual(parsed.diagnostics, [], `${name} should have 0 diagnostics`);
    totalProfiles += parsed.profiles.length;
  }
  assert.equal(totalProfiles, 9);

  // Verify intentional diagnostics test QoS catches all 6 categories
  const diagPath = path.join(qosDir, "qos_diagnostics_test.xml");
  const diagParsed = parseDdsQosXml(fs.readFileSync(diagPath, "utf8"), diagPath);
  const codes = new Set(diagParsed.diagnostics.map((d) => d.code));
  assert.ok(codes.has("qos.durabilityWithBestEffort"));
  assert.ok(codes.has("qos.resourceLimitsInconsistent"));
  assert.ok(codes.has("qos.depthExceedsResourceLimits"));
  assert.ok(codes.has("qos.deadlineLessThanFilter"));
  assert.ok(codes.has("qos.rxoMismatch"));
  assert.ok(codes.has("qos.invalidReliability"));
});

test("DDS XML <types> and <domain_library> <topic> files parse cleanly", () => {
  const xmlDir = path.resolve(__dirname, "../../samples/dds-xml");
  const commonPath = path.join(xmlDir, "sim_common_types.xml");
  const topicsPath = path.join(xmlDir, "sim_radar_topics.xml");

  const common = parseDdsQosXml(fs.readFileSync(commonPath, "utf8"), commonPath);
  const topics = parseDdsQosXml(fs.readFileSync(topicsPath, "utf8"), topicsPath);

  assert.equal(common.isDdsQos, true);
  assert.deepEqual(common.diagnostics, []);
  assert.equal(common.symbols.length, 6);

  assert.equal(topics.isDdsQos, true);
  assert.deepEqual(topics.diagnostics, []);
  assert.equal(topics.symbols.length, 3);
  assert.equal(topics.topics.length, 3);
  assert.equal(topics.topics[0]?.name, "sim/sensors/radar_tracks");
  assert.equal(topics.topics[0]?.typeRef, "SimXml::RadarTrack");
  assert.equal(topics.topics[0]?.domainId, 42);
  const radarTrack = topics.symbols.find((s) => s.qualifiedName === "SimXml::RadarTrack");
  assert.ok(radarTrack);
  assert.equal(radarTrack.isTopic, true);
  assert.equal(radarTrack.fields.filter((f) => f.isKey).length, 2);
});
