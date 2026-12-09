import type { Ajv2020 } from "ajv/dist/2020.js";
import type { DataLane } from "./disclosure.js";
import type { Status } from "./kernel.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- records are validated JSON */
export type Json = any;

export interface WorkConfig {
  /** Repository root, for packs/. */
  root: string;
  /**
   * Called after a commit that accepted a package, to open its pull request. The app sets it; tests
   * that do not set it open nothing.
   */
  publish?: (packageId: string, revision: number) => void;
  /**
   * Called after a commit that changes sign-off. The app sets it; tests that do not set it post nothing.
   */
  signOff?: (packageId: string, revision: number, reason: "reject" | "return" | "in-work" | "pre-check" | "head", sha: string) => void;
  ajv: Ajv2020;
  /** Seconds a claim lasts without a heartbeat before the sweep marks the run lost. */
  leaseSeconds?: number;
  /**
   * The sweep's memory of the controller (specification 22): when it started, how often the timer
   * sweeps (0 means only on demand), when it last swept, and whether an outage is being reported.
   */
  supervision?: { startedAt: number; sweepSeconds: number; lastSweepAt?: number; outage?: boolean; outageUntil?: number; issued?: Set<string> };
  guidedPreparation?: boolean;
  preparedRelease?: boolean;
  /** Control Rod's own folder for the practice project's sample copy. Default ~/.controlrod/practice. */
  practiceDir?: string;
  preparationSources?: Record<string,{kind:"document"|"policy";revision:string;path:string}>;
  preparationRepositories?: Record<string,string>;
  /** The data lane the owner classified each configured document, policy and repository source as. */
  preparationLanes?: Record<string, DataLane>;
}

export interface PackageRow {
  id: string;
  revision: number;
  status: Status;
  capture_id: string | null;
  body: Json;
  updated_at: Date;
}
