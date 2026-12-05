// Runs the Runner contract against the fake Charts runner and against the
// Lookout's own runner from its entry point, on script files in a
// temporary folder.

import { processRunner } from "../../scripts/lookout.ts";
import { chartsRunner } from "./fake-charts.ts";
import { runnerContract } from "./runner-contract.ts";

runnerContract("the fake Charts runner", chartsRunner);
runnerContract("the Lookout's runner", () => processRunner);
