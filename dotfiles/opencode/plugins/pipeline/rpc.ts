import { Rpc } from "@opencode/plugin/rpc";

export const DECISIONS = ["once", "always", "reject"] as const;

export type pendingPermission =
{
	id:				string;
	sessionID:		string;
	ownerSessionID:	string;
	pipelineId:		string;
	pipelineName:	string;
	nodeName:		string;
	action:			string;
	resources:		string[];
};

export const PipelineRpc = Rpc.define(
{
	id: "pipeline",
	methods:
	{
		snapshot:
		{
			input:	{ type: "object", additionalProperties: false },
			output:
			{
				type:		"object",
				properties:	{ pipelines: { type: "array" }, permissions: { type: "array" } },
				required:	["pipelines", "permissions"],
			},
		},
		clear:
		{
			input:
			{
				type:					"object",
				properties:				{ sessionID: { type: "string" }, name: { type: "string" } },
				required:				["sessionID", "name"],
				additionalProperties:	false,
			},
			output:
			{
				type:		"object",
				properties:	{ removed: { type: "number" } },
				required:	["removed"],
			},
		},
		stop:
		{
			input:
			{
				type:					"object",
				properties:				{ sessionID: { type: "string" } },
				required:				["sessionID"],
				additionalProperties:	false,
			},
			output:
			{
				type:		"object",
				properties:	{ stopped: { type: "number" } },
				required:	["stopped"],
			},
		},
		permissionReply:
		{
			input:
			{
				type:					"object",
				properties:				{ requestID: { type: "string" }, decision: { type: "string", enum: DECISIONS } },
				required:				["requestID", "decision"],
				additionalProperties:	false,
			},
			output:	{ type: "object" },
		},
		gateValidate:
		{
			input:
			{
				type:					"object",
				properties:				{ agentId: { type: "string" }, round: { type: "number" } },
				required:				["agentId", "round"],
				additionalProperties:	false,
			},
			output:	{ type: "object" },
		},
	},
	events:
	{
		updated:
		{
			schema:
			{
				type:		"object",
				properties:	{ pipelines: { type: "array" }, permissions: { type: "array" } },
				required:	["pipelines", "permissions"],
			},
		},
		alert:
		{
			schema:
			{
				type:		"object",
				properties:	{ pipeline: { type: "string" }, node: { type: "string" }, error: { type: "string" }, blocked: { type: "array", items: { type: "string" } }, paused: { type: "boolean" }, ownerSessionID: { type: "string" }, pipelineId: { type: "string" } },
				required:	["pipeline", "node", "error", "ownerSessionID", "pipelineId"],
			},
		},
	},
});

