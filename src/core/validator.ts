// Semantic validation (spec §4.8) and resolution into nets.
import { iconNames, lookupBuiltin, resolveIcon } from "./library";
import {
  ComponentDecl,
  Diagnostic,
  Diagram,
  Instance,
  PortDecl,
  SourceLoc,
  TypedSignal,
  TypeRef,
  typeToString,
  vectorWidth,
} from "./model";

export interface ResolvedInstance {
  inst: Instance;
  comp: ComponentDecl;
  /** port name -> signal name */
  connections: Map<string, string>;
}

export interface NetEndpoint {
  instance: string;
  port: PortDecl;
}

export interface Net {
  signal: TypedSignal;
  endpoints: NetEndpoint[];
}

export interface ResolvedDiagram {
  diagram: Diagram;
  instances: ResolvedInstance[];
  nets: Net[];
}

export interface ValidationResult {
  resolved: ResolvedDiagram;
  diagnostics: Diagnostic[];
}

/** Returns an error message, or undefined when the port can connect to the signal. */
export function checkTypes(port: TypeRef, signal: TypeRef): string | undefined {
  if (port.kind === "any") return undefined;
  if (port.kind === "analog") {
    // Library analog pins accept a single-wire signal (spec §13: analog typing still open).
    return signal.kind === "std_logic" ? undefined : "analog pins connect to std_logic signals";
  }
  if (port.kind !== signal.kind) return "types are incompatible";
  if (port.kind === "std_logic_vector" && signal.kind === "std_logic_vector") {
    const pw = vectorWidth(port);
    const sw = vectorWidth(signal);
    if (pw !== undefined && sw !== undefined && pw !== sw) return `vector widths differ (${pw} vs ${sw} bits)`;
  }
  return undefined;
}

export function validate(d: Diagram): ValidationResult {
  const diags: Diagnostic[] = [];
  const err = (message: string, loc: SourceLoc) => diags.push({ severity: "error", phase: "semantic", message, loc });
  const warn = (message: string, loc: SourceLoc) =>
    diags.push({ severity: "warning", phase: "semantic", message, loc });

  // Local component declarations
  const local = new Map<string, ComponentDecl>();
  for (const c of d.components) {
    if (local.has(c.name)) {
      err(`Component '${c.name}' is declared more than once.`, c.loc);
      continue;
    }
    if (lookupBuiltin(c.name)) {
      warn(`Component '${c.name}' overrides the built-in library component with the same name.`, c.loc);
    }
    if (c.symbolRef) {
      c.icon = resolveIcon(c.symbolRef.name);
      if (!c.icon) {
        err(`Unknown symbol '${c.symbolRef.name}'. Use a library symbol: ${iconNames().join(", ")}.`, c.symbolRef.loc);
      }
    }
    const seen = new Set<string>();
    for (const p of c.ports) {
      if (seen.has(p.name)) err(`Port '${p.name}' is declared more than once in component '${c.name}'.`, p.loc);
      seen.add(p.name);
    }
    local.set(c.name, c);
  }

  // Signals
  // Typed copies; the parsed diagram is left unchanged.
  const signals = new Map<string, TypedSignal>();
  for (const s of d.signals) {
    if (signals.has(s.name)) err(`Signal '${s.name}' is declared more than once.`, s.loc);
    else signals.set(s.name, s.type ? { ...s, type: s.type, inferred: false } : { ...s, type: { kind: "std_logic" }, inferred: true });
  }

  // Instances and port maps
  const instances: ResolvedInstance[] = [];
  const instNames = new Set<string>();
  const endpoints = new Map<string, NetEndpoint[]>();
  const referenced = new Set<string>();

  // Untyped signals (`signal x;`) take the type of the first typed port they connect to.
  // Analog library pins count as std_logic; `any` ports give no type; a signal left without
  // one (unconnected, or only on `any` ports) is std_logic.
  const typeSource = new Map<string, string>();
  for (const inst of d.instances) {
    const comp = local.get(inst.component) ?? lookupBuiltin(inst.component);
    if (!comp) continue;
    for (const a of inst.assocs) {
      const sig = signals.get(a.signal);
      const port = comp.ports.find((p) => p.name === a.port);
      if (!sig || !port || port.type.kind === "any" || sig.inferred === false || typeSource.has(sig.name)) continue;
      sig.type = port.type.kind === "analog" ? { kind: "std_logic" } : port.type;
      typeSource.set(sig.name, `${inst.name}.${port.name}`);
    }
  }
  for (const s of signals.values()) if (s.inferred && !typeSource.has(s.name)) s.type = { kind: "std_logic" };

  for (const inst of d.instances) {
    if (instNames.has(inst.name)) err(`Instance name '${inst.name}' is used more than once.`, inst.loc);
    instNames.add(inst.name);

    // Resolution order (spec §5.5): local declaration, then built-in library.
    const comp = local.get(inst.component) ?? lookupBuiltin(inst.component);
    if (!comp) {
      err(
        `Unknown component '${inst.component}'. Declare it with 'component ${inst.component} is ... end;' or use a built-in library component.`,
        inst.componentLoc,
      );
      continue;
    }

    const ports = new Map(comp.ports.map((p) => [p.name, p]));
    const connections = new Map<string, string>();
    const attempted = new Set<string>(); // ports mapped, even if the mapping had an error
    for (const a of inst.assocs) {
      // Track references first so one error does not cascade into "not connected" warnings.
      referenced.add(a.signal);
      const port = ports.get(a.port);
      const sig = signals.get(a.signal);
      if (!port) {
        const known = comp.ports.map((p) => p.name).join(", ") || "(none)";
        const hint = comp.builtin
          ? ` To name ports freely, declare your own component with 'symbol : ${comp.name};'.`
          : "";
        err(`Component '${comp.name}' has no port '${a.port}'. Available ports: ${known}.${hint}`, a.portLoc);
      }
      if (!sig) err(`Signal '${a.signal}' is not declared. Add 'signal ${a.signal};'.`, a.signalLoc);
      if (!port || !sig) continue;
      if (attempted.has(a.port)) {
        err(`Port '${a.port}' is mapped more than once in instance '${inst.name}'.`, a.portLoc);
        continue;
      }
      attempted.add(a.port);
      const problem = checkTypes(port.type, sig.type);
      if (problem) {
        const src = sig.inferred ? ` (type taken from ${typeSource.get(sig.name)})` : "";
        const hint = sig.inferred ? "" : ` Or leave the type out (signal ${sig.name};) to take it from the ports.`;
        err(
          `Type mismatch on ${inst.name}.${a.port}: port is ${typeToString(port.type)} but signal '${sig.name}'${src} is ${typeToString(sig.type)} (${problem}).${hint}`,
          a.signalLoc,
        );
        continue;
      }
      connections.set(a.port, a.signal);
      const list = endpoints.get(sig.name) ?? [];
      list.push({ instance: inst.name, port });
      endpoints.set(sig.name, list);
    }

    // Unconnected inputs: warning for custom components (built-ins expose optional default pins).
    if (!comp.builtin) {
      for (const p of comp.ports) {
        if (p.dir === "in" && !attempted.has(p.name)) {
          warn(`Input port ${inst.name}.${p.name} is not connected.`, inst.loc);
        }
      }
    }

    instances.push({ inst, comp, connections });
  }

  // Net-level rules
  const nets: Net[] = [];
  for (const s of signals.values()) {
    const eps = endpoints.get(s.name) ?? [];
    if (eps.length === 0 && !referenced.has(s.name)) warn(`Signal '${s.name}' is declared but not connected.`, s.loc);
    // Diagram Bus signals are exempt from driver checks (spec §4.8).
    if (s.type.kind !== "bus") {
      const drivers = eps.filter((e) => e.port.dir === "out");
      if (drivers.length > 1) {
        warn(
          `Signal '${s.name}' has multiple drivers: ${drivers.map((e) => `${e.instance}.${e.port.name}`).join(", ")}.`,
          s.loc,
        );
      }
    }
    nets.push({ signal: s, endpoints: eps });
  }

  // Layout references
  // Signals drawn as diagram ports (terminals): one endpoint, or consumers only.
  const terminalSignals = new Set(
    nets.filter((n) => n.endpoints.length === 1 || (n.endpoints.length > 1 && !n.endpoints.some((e) => e.port.dir !== "in"))).map((n) => n.signal.name),
  );
  // Groups: members must exist and belong to one group; names must not clash.
  const groupNames = new Set<string>();
  const inGroup = new Map<string, string>();
  for (const g of d.layout.groups) {
    if (instNames.has(g.name) || signals.has(g.name) || groupNames.has(g.name)) {
      err(`Group name '${g.name}' is already used by ${groupNames.has(g.name) ? "another group" : instNames.has(g.name) ? "an instance" : "a signal"}.`, g.loc);
      continue;
    }
    groupNames.add(g.name);
    const keep: string[] = [];
    for (const m of g.members) {
      if (!instNames.has(m)) warn(`Group '${g.name}' refers to unknown instance '${m}'.`, g.loc);
      else if (inGroup.has(m)) warn(`'${m}' is already in group '${inGroup.get(m)}'; an instance can be in one group only.`, g.loc);
      else {
        inGroup.set(m, g.name);
        keep.push(m);
      }
    }
    g.members = keep;
  }
  d.layout.groups = d.layout.groups.filter((g) => groupNames.has(g.name) && g.members.length > 0);

  // Notes: free text boxes; their names must not clash with anything else.
  const noteNames = new Set<string>();
  d.layout.notes = d.layout.notes.filter((n) => {
    const by = noteNames.has(n.name) ? "another note" : groupNames.has(n.name) ? "a group" : instNames.has(n.name) ? "an instance" : signals.has(n.name) ? "a signal" : "";
    if (by) {
      err(`Note name '${n.name}' is already used by ${by}.`, n.loc);
      return false;
    }
    noteNames.add(n.name);
    return true;
  });

  for (const n of d.layout.nodes) {
    if (groupNames.has(n.instance)) continue; // group settings: label, comment, color, position, size, column, row, region
    if (noteNames.has(n.instance)) {
      const other = n.column !== undefined || n.row !== undefined || n.region || n.label !== undefined || n.comment !== undefined || n.ports !== undefined;
      if (other) warn(`'${n.instance}' is a note: only position, size and color apply to it.`, n.loc);
      continue;
    }
    if (!instNames.has(n.instance)) {
      // Signals: color => ... draws the wire in that colour; a diagram port can also be placed.
      const blockOnly = n.column !== undefined || n.row !== undefined || n.region || n.size || n.label !== undefined || n.comment !== undefined || n.ports !== undefined;
      if (terminalSignals.has(n.instance)) {
        if (blockOnly) warn(`'${n.instance}' is a diagram port: only position and color apply to it.`, n.loc);
        continue;
      }
      if (signals.has(n.instance)) {
        if (blockOnly || n.position !== "auto" || n.locked) {
          warn(`'${n.instance}' is a signal: only color applies to it (it is not drawn as a diagram port, so it cannot be placed).`, n.loc);
        }
        continue;
      }
      warn(`Layout refers to unknown instance '${n.instance}'.`, n.loc);
      continue;
    }
    if (d.layout.mode !== "auto" && n.position !== "auto" && (n.column !== undefined || n.row !== undefined || n.region)) {
      warn(`'${n.instance}' has a position; column, row and region are ignored for it.`, n.loc);
    }
  }

  // Port sides
  const seenSide = new Set<string>();
  for (const s of d.layout.ports) {
    const ri = instances.find((i) => i.inst.name === s.instance);
    if (!ri) warn(`Layout refers to unknown instance '${s.instance}'.`, s.loc);
    else if (!ri.comp.ports.some((p) => p.name === s.port)) warn(`Instance '${s.instance}' has no port '${s.port}'.`, s.loc);
    else if (seenSide.has(`${s.instance}.${s.port}`)) warn(`Side of '${s.instance}.${s.port}' is set more than once; the last one applies.`, s.loc);
    seenSide.add(`${s.instance}.${s.port}`);
  }

  return { resolved: { diagram: d, instances, nets }, diagnostics: diags };
}
