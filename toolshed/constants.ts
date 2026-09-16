export const MAX_SEARCH_LIMIT = 50;
export const MCP_INSTRUCTIONS = `This toolshed exposes provider tools via progressive discovery.
1. Call search_tools with an RE2 regular expression (RBAC-filtered). It matches
   case-insensitively against each tool's full definition: name, description,
   tags, and input schema — so you can select on parameters too, e.g.
   'workspaceId'. Cover synonyms with alternation, e.g. 'database|postgres|sql'.
   Use '.' to list everything. No match means no tool's definition matched the
   pattern — broaden it before concluding the capability is missing.
2. Call get_tool_schema with a tool name for its input schema.
3. Call tools/call with that tool name and arguments.
Provider tools are intentionally omitted from tools/list to save context.`;
