import { Rpc } from "@opencode/plugin/rpc";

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
				properties:	{ pipelines: { type: "array" } },
				required:	["pipelines"],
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
	},
	events:
	{
		updated:
		{
			schema:
			{
				type:		"object",
				properties:	{ pipelines: { type: "array" } },
				required:	["pipelines"],
			},
		},
	},
});

