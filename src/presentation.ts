import type {Assessment} from './assessment.ts';
import type {RouteDecision} from './route-review.ts';
import type {Plan,PlanDecision} from './plan.ts';
import type {ExecutionOutcome} from './task-orchestrator.ts';
import type {TestEvidence} from './verification-evidence.ts';
import type {VerificationResult} from './verification.ts';
import type {listWorkflows,WorkflowRecord} from './workflow-journal.ts';
import type {inspectReconciliation} from './reliability/reconciliation.ts';
import type {TelemetryHistory} from './telemetry/storage.ts';
import type {DoctorReport} from './developer/doctor.ts';

export type GateKind='route'|'context'|'plan'|'execution'|'tool'|'test'|'disclosure'|'final-review'|'recovery'|'connector'|'preference'|'export'|'generic';
export type GateSpec=Readonly<{kind:GateKind;choices:'binary'|'route'|'clarify'}>;
export const binary=(kind:GateKind):GateSpec=>({kind,choices:'binary'});
export type Ask=(description:string,spec?:GateSpec)=>Promise<string>;
export type Approve=(description:string,spec?:GateSpec)=>Promise<boolean>;
export type TestSummary=Pick<TestEvidence,'path'|'status'|'exitCode'|'outputTruncated'>;
export type Presentation=
  | {kind:'assessment';value:Assessment}
  | {kind:'route';value:RouteDecision}
  | {kind:'plan';value:Plan}
  | {kind:'plan-decision';value:PlanDecision}
  | {kind:'execution';value:ExecutionOutcome}
  | {kind:'test';value:TestSummary}
  | {kind:'verification';value:VerificationResult}
  | {kind:'history';value:ReturnType<typeof listWorkflows>}
  | {kind:'workflow';value:WorkflowRecord}
  | {kind:'reconciliation';value:ReturnType<typeof inspectReconciliation>}
  | {kind:'metrics';value:TelemetryHistory}
  | {kind:'doctor';value:DoctorReport}
  | {kind:'component-phase';value:import('./components/install.ts').InstallPhase}
  | {kind:'component-maintenance';value:import('./components/lifecycle.ts').MaintenanceResult}
  | {kind:'component-install';value:Awaited<ReturnType<typeof import('./components/install.ts').installYtk>>}
  | {kind:'memory-capture';value:Awaited<ReturnType<typeof import('./memory/capture.ts').captureMemory>>}
  | {kind:'component-registration';value:Awaited<ReturnType<typeof import('./components/memory-registration.ts').registerYtk>>|Awaited<ReturnType<typeof import('./components/memory-registration.ts').probeRegisteredYtk>>};
export function testSummary({path,status,exitCode,outputTruncated}:TestEvidence):TestSummary{return {path,status,exitCode,outputTruncated};}
