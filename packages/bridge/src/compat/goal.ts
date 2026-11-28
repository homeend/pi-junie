// Goal support uses descriptor metadata, NOT an invented AIR capability-array string.
// This predicate is standalone: callers supply facts, never Pi implementation objects.
export type GoalAvailability = { available: true } | { available: false; reason: string };

export interface GoalAvailabilityFacts {
	nodeVersion: string;
	pluginsEnabled: boolean;
	goalEnabled: boolean;
	packageEnabled: boolean;
	packageFound: boolean;
	apiVersion?: number;
	factoryAvailable: boolean;
	implementationAvailable: boolean;
}

export function resolveGoalAvailability(facts: GoalAvailabilityFacts): GoalAvailability {
	const major = Number(facts.nodeVersion.replace(/^v/, "").split(".")[0]);
	if (!Number.isInteger(major) || major < 24) return { available: false, reason: "Goal mode requires Node >=24." };
	if (!facts.pluginsEnabled) return { available: false, reason: "Goal mode is disabled by PI_AIR_PLUGINS=0." };
	if (!facts.goalEnabled) return { available: false, reason: "Goal mode is disabled by PI_AIR_GOAL=0." };
	if (!facts.packageEnabled) return { available: false, reason: "The pi-junie-goal package is switched off in Pi settings." };
	if (!facts.packageFound) return { available: false, reason: "The bundled pi-junie-goal package is unavailable." };
	if (facts.apiVersion !== 1 || !facts.factoryAvailable) return { available: false, reason: "Goal mode requires public control API version 1." };
	if (!facts.implementationAvailable) return { available: false, reason: "The AIR goal adapter is not available." };
	return { available: true };
}
