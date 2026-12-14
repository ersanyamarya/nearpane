export const isHelpRequested = (args) => args.includes("--help") || args.includes("-h");

export const printHelp = ({ description, options = [], usage }) => {
	const lines = [description, "", `Usage: ${usage}`];

	if (options.length > 0) {
		lines.push("", "Options:");
		for (const option of options) {
			lines.push(`  ${option.flag.padEnd(20)}${option.description}`);
		}
	}

	console.log(lines.join("\n"));
};
