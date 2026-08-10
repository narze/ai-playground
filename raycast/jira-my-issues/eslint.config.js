// CommonJS on purpose: the package is not `"type": "module"`, because that
// would break `ray build`.
const raycastConfig = require("@raycast/eslint-config");

module.exports = [...raycastConfig];
