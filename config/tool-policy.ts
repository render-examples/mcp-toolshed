import type { ToolPolicyManifest } from "../toolshed/types.js";

// `workspaceId` is forced into the schema and named as the scope argument, so a
// scoped key can only act on the workspaces it was granted. `list_workspaces`
// takes no workspaceId and is therefore unscoped — a scoped key can still see
// that other workspaces exist, it just cannot touch them.
const renderRead = (requiredArguments: string[] = ["workspaceId"]) => ({
	mutates: false,
	requiredArguments,
	...(requiredArguments.includes("workspaceId")
		? { scopeArgument: "workspaceId" }
		: {}),
});

const renderWrite = (requiredArguments: string[] = ["workspaceId"]) => ({
	mutates: true,
	requiredArguments,
	...(requiredArguments.includes("workspaceId")
		? { scopeArgument: "workspaceId" }
		: {}),
});

/**
 * Explicit upstream allowlists. Tools added or renamed upstream remain unavailable
 * until reviewed and added here.
 */
export const renderToolPolicy: ToolPolicyManifest = {
	create_cron_job: renderWrite(),
	create_key_value: renderWrite(),
	create_postgres: renderWrite(),
	create_static_site: renderWrite(),
	create_web_service: renderWrite(),
	get_deploy: renderRead(),
	get_key_value: renderRead(),
	get_metrics: renderRead(),
	get_postgres: renderRead(),
	get_service: renderRead(),
	list_deploys: renderRead(),
	list_key_value: renderRead(),
	list_log_label_values: renderRead(),
	list_logs: renderRead(),
	list_postgres_instances: renderRead(),
	list_services: renderRead(),
	list_workspaces: renderRead([]),
	trigger_deploy: renderWrite(),
	// Every value here is a secret by definition, and the key names are chosen
	// by the caller — no heuristic can classify them.
	update_environment_variables: {
		...renderWrite(),
		redactPaths: ["envVars[].value"],
	},
};

const githubRead = { mutates: false };

const githubWrite = { mutates: true };

export const githubToolPolicy: ToolPolicyManifest = {
	get_me: githubRead,
	get_file_contents: githubRead,
	list_branches: githubRead,
	list_commits: githubRead,
	list_issues: githubRead,
	list_pull_requests: githubRead,
	issue_read: githubRead,
	pull_request_read: githubRead,
	search_code: githubRead,
	search_issues: githubRead,
	search_pull_requests: githubRead,
	search_repositories: githubRead,
	add_issue_comment: githubWrite,
	create_branch: githubWrite,
	create_or_update_file: githubWrite,
	create_pull_request: githubWrite,
	fork_repository: githubWrite,
	push_files: githubWrite,
	update_pull_request: githubWrite,
};
