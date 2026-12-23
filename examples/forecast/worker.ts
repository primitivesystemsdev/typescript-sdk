import { parentPort, workerData } from "node:worker_threads";
import { forecast } from "./jobs/demand.ts";

if (!parentPort) throw new Error("Start this worker through local.ts");
parentPort.postMessage(await forecast(workerData));
