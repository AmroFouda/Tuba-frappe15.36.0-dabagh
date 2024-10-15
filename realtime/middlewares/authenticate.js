const cookie = require("cookie");
const fs = require("fs");
const path = require("path");
const request = require("superagent");
const { get_url } = require("../utils");

const { get_conf } = require("../../node_utils");
const conf = get_conf();
const bench_path = path.resolve(__dirname, "..", "..", "..", "..");

function authenticate_with_frappe(socket, next) {
	let namespace = socket.nsp.name;
	namespace = namespace.slice(1, namespace.length); // remove leading `/`

	if (!fs.existsSync(path.resolve(bench_path, `sites/${namespace}/site_config.json`))) {
		next(new Error("Invalid namespace"));
		return;
	}

	const originURL = new URL(socket.request.headers.origin);
	const host = get_hostname(socket.request.headers.host);
	const origin = get_hostname(socket.request.headers.origin);
	const site_domain = namespace;
	const site_conf = read_config(`sites/${site_domain}/site_config.json`);
	var cors_allowed = false;
	if (site_conf && site_conf.allow_cors) {
		const cors_conf = site_conf.allow_cors;
		if (typeof(cors_conf) == 'string') {
			cors_allowed = (cors_conf == '*');
		} else if (Array.isArray(cors_conf)) {
			cors_allowed = cors_conf.includes(originURL.host);
		}
	}

	if (host != origin && !cors_allowed) {
		next(new Error("Invalid origin"));
		return;
	}

	if (!socket.request.headers.cookie) {
		next(new Error("No cookie transmitted."));
		return;
	}

	let cookies = cookie.parse(socket.request.headers.cookie || "");
	let authorization_header = socket.request.headers.authorization;

	if (!cookies.sid && !authorization_header) {
		next(new Error("No authentication method used. Use cookie or authorization header."));
		return;
	}
	const nginx_port = site_conf && site_conf.nginx_port ? ":" + site_conf.nginx_port : '';
	const req_url = `${originURL.protocol}//${site_domain}${nginx_port}/api/method/frappe.realtime.get_user_info`;
	let auth_req = request.get(req_url);
	if (cookies.sid) {
		auth_req = auth_req.query({ sid: cookies.sid });
	} else {
		auth_req = auth_req.set("Authorization", authorization_header);
	}

	auth_req
		.type("form")
		.then((res) => {
			socket.user = res.body.message.user;
			socket.user_type = res.body.message.user_type;
			socket.sid = cookies.sid;
			socket.authorization_header = authorization_header;
			next();
		})
		.catch((e) => {
			next(new Error(`Unauthorized: ${e}`));
		});
}

function get_site_name(socket) {
	if (socket.site_name) {
		return socket.site_name;
	} else if (socket.request.headers["x-frappe-site-name"]) {
		socket.site_name = get_hostname(socket.request.headers["x-frappe-site-name"]);
	} else if (
		conf.default_site &&
		["localhost", "127.0.0.1"].indexOf(get_hostname(socket.request.headers.host)) !== -1
	) {
		socket.site_name = conf.default_site;
	} else if (socket.request.headers.origin) {
		socket.site_name = get_hostname(socket.request.headers.origin);
	} else {
		socket.site_name = get_hostname(socket.request.headers.host);
	}
	return socket.site_name;
}

function get_hostname(url) {
	if (!url) return undefined;
	if (url.indexOf("://") > -1) {
		url = url.split("/")[2];
	}
	return url.match(/:/g) ? url.slice(0, url.indexOf(":")) : url;
}

function read_config(file_path) {
	var site_conf = {};
	const full_path = path.resolve(bench_path, file_path);

	if (fs.existsSync(full_path)) {
		var bench_config = JSON.parse(fs.readFileSync(full_path));
		for (var key in bench_config) {
			if (bench_config[key]) {
				site_conf[key] = bench_config[key];
			}
		}
	}
	return site_conf;
};

module.exports = authenticate_with_frappe;
