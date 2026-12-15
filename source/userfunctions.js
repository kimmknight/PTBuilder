getExistingDevice = function(deviceName) {
    var device = ipc.network().getDevice(deviceName);
    if (!device) { throw new Error("Object " + deviceName + " does not exist"); }
    return device;
}

addDevice = function(deviceName, deviceModel, x, y) {
    var deviceType = allDeviceTypes[deviceModel];
    var originalDeviceName = ipc.appWindow().getActiveWorkspace().getLogicalWorkspace().addDevice(deviceType, deviceModel, x, y);

    if (!originalDeviceName) { return false; }

    var device = ipc.network().getDevice(originalDeviceName);
    device.setName(deviceName);

    if (deviceType <= 1 || deviceType == 16) {
        device.skipBoot();
    }

    return true;
}

addModule = function(deviceName, slot, model) {
    var device = getExistingDevice(deviceName);

    powerState = device.getPower();
    device.setPower(false);

    var moduleType = allModuleTypes[model];
    result = device.addModule(slot, moduleType, model);

    if (powerState) {
        device.setPower(true);
        var deviceType = device.getType();
        if (deviceType <= 1 || deviceType == 16) {
            device.skipBoot();
        }
    }

    if (result != true) { return false; }

    return true;
}

addLink = function(device1Name, device1Interface, device2Name, device2Interface, linkType) {
    var linkType = allLinkTypes[linkType];
    result = ipc.appWindow().getActiveWorkspace().getLogicalWorkspace().createLink(device1Name, device1Interface, device2Name, device2Interface, linkType);
    if (result != true) { return false; }

    return true;
}

configurePcIp = function(deviceName, dhcpEnabled = undefined, ipaddress = undefined, subnetMask = undefined, defaultGateway = undefined, dnsServer = undefined) {
    var device = getExistingDevice(deviceName);
    var port = device.getPort("FastEthernet0");
    if (dhcpEnabled) device.setDhcpFlag(dhcpEnabled);
    if (ipaddress && subnetMask) port.setIpSubnetMask(ipaddress, subnetMask);
    if (defaultGateway) port.setDefaultGateway(defaultGateway);
    if (dnsServer) port.setDnsServerIp(dnsServer);
}

configurePcIpv6 = function(deviceName, autoConfig = false, ipv6Address = undefined, prefix = 64, defaultGateway = undefined) {
    var device = getExistingDevice(deviceName);
    var port = device.getPort("FastEthernet0");
    port.setIpv6Enabled(true);
    port.setIpv6AddressAutoConfig(autoConfig);
    if (ipv6Address) port.addIpv6Address(ipv6Address, prefix, 0, false);
    if (defaultGateway) port.setv6DefaultGateway(defaultGateway);
}

expandInterfaceRanges = function(commandsArray) {
    // The 3560-24PS ignores "interface range" when it is sent through enterCommand.
    // Rewrite each range as one "interface" block per port, which does work.
    // A range block ends at exit, end, or a command that starts another mode.
    var endsBlock = /^(exit|end|interface|vlan\s+\d+|router|line|hostname)\b/i;
    var result = [];
    for (var i = 0; i < commandsArray.length; i++) {
        var match = commandsArray[i].trim().match(/^interface\s+range\s+(.+)$/i);
        var ports = match ? expandPortList(match[1]) : null;
        if (!ports) {
            result.push(commandsArray[i]);
            continue;
        }
        var block = [];
        while (i + 1 < commandsArray.length && !endsBlock.test(commandsArray[i + 1].trim())) {
            block.push(commandsArray[++i]);
        }
        // a plain "exit" ends the block and is replaced by the exit after each port
        if (i + 1 < commandsArray.length && /^exit$/i.test(commandsArray[i + 1].trim())) { i++; }
        for (var port of ports) {
            result.push("interface " + port);
            result = result.concat(block);
            result.push("exit");
        }
    }
    return result;
}
expandPortList = function(list) {
    // "FastEthernet0/1 - 4, GigabitEthernet0/1" -> ["FastEthernet0/1", ..., "GigabitEthernet0/1"]
    // Returns null when the list is not understood, so the line is sent unchanged.
    var ports = [];
    for (var item of list.split(",")) {
        var m = item.trim().match(/^([A-Za-z][A-Za-z-]*)\s*((?:\d+\/)*)(\d+)(?:\s*-\s*(?:[A-Za-z][A-Za-z-]*\s*(?:\d+\/)*)?(\d+))?$/);
        if (!m) { return null; }
        var first = parseInt(m[3]), last = m[4] === undefined ? first : parseInt(m[4]);
        if (last < first || last - first > 99) { return null; }
        for (var n = first; n <= last; n++) { ports.push(m[1] + m[2] + n); }
    }
    return ports;
}
configureIosDevice = function(deviceName, commands) {
    var device = getExistingDevice(deviceName);
    var deviceType = device.getType();
    if (deviceType <= 1 || deviceType == 16) {
        device.skipBoot();
    }
    commandsArray = expandInterfaceRanges(commands.split("\n"));
    device.enterCommand("!", "global");
    for (var command of commandsArray) {
        device.enterCommand(command, "");
    }
    device.enterCommand("write memory", "enable");
}

exportNetwork = function() {
    // Reads the open network and returns PTBuilder code that rebuilds it.
    // Output order: addDevice, addModule, addLink, configureIosDevice, configurePcIp.
    var network = ipc.network();
    var devices = [];
    for (var i = 0; i < network.getDeviceCount(); i++) {
        devices.push(network.getDeviceAt(i));
    }

    // a blank file still holds the Power Distribution Device: treat that alone as nothing to export
    var userDevices = 0;
    for (var u of devices) {
        if (String(u.getModel()) != "Power Distribution Device") { userDevices++; }
    }
    if (userDevices == 0) { return ""; }

    // link type number -> PTBuilder name (prefer the short names)
    var linkNames = {};
    for (var linkName in allLinkTypes) {
        if (linkName.startsWith("ethernet-")) { continue; }
        if (!(allLinkTypes[linkName] in linkNames)) { linkNames[allLinkTypes[linkName]] = linkName; }
    }

    var deviceLines = [];
    var moduleLines = [];
    var linkLines = [];
    var configLines = [];
    var seenLinks = {};

    for (var d of devices) {
        var name = d.getName();
        var type = d.getType();

        deviceLines.push("addDevice(" + JSON.stringify(name) + ", " + JSON.stringify(String(d.getModel())) + ", " +
            Math.round(d.getCenterXCoordinate()) + ", " + Math.round(d.getCenterYCoordinate()) + ");");

        // modules added to routers and switches. Built-in parts have no slot path or model;
        // empty slots come back as null. Parents are visited before children, so nested
        // modules (e.g. an SFP in an HWIC) are added in a working order.
        if (type == 0 || type == 1 || type == 16) {
            var walkModules = function(mod) {
                for (var m = 0; m < mod.getModuleCount(); m++) {
                    var child = mod.getModuleAt(m);
                    if (!child) { continue; }
                    var slotPath = String(child.getSlotPath());
                    var moduleModel = "";
                    try { moduleModel = String(child.getDescriptor().getModel()); } catch (e) { moduleModel = ""; }
                    if (slotPath && moduleModel && (moduleModel in allModuleTypes)) {
                        moduleLines.push("addModule(" + JSON.stringify(name) + ", " + JSON.stringify(slotPath) + ", " + JSON.stringify(moduleModel) + ");");
                    }
                    walkModules(child);
                }
            };
            try { walkModules(d.getRootModule()); } catch (e) { }
        }

        for (var p = 0; p < d.getPortCount(); p++) {
            var port = d.getPortAt(p);
            var link = port.getLink();
            if (!link) { continue; }

            var port1 = link.getPort1();
            var port2 = link.getPort2();
            var otherPort = (port1.getOwnerDevice().getName() == name && port1.getName() == port.getName()) ? port2 : port1;
            var otherName = otherPort.getOwnerDevice().getName();

            var key = [name + "|" + port.getName(), otherName + "|" + otherPort.getName()].sort().join("||");
            if (seenLinks[key]) { continue; }
            seenLinks[key] = true;

            var linkType = linkNames[link.getConnectionType()] || "auto";
            linkLines.push("addLink(" + JSON.stringify(name) + ", " + JSON.stringify(port.getName()) + ", " +
                JSON.stringify(otherName) + ", " + JSON.stringify(otherPort.getName()) + ", " + JSON.stringify(linkType) + ");");
        }

        if (type == 0 || type == 1 || type == 16) {
            // the startup file only matches the running config after a save
            d.enterCommand("write memory", "enable");
            var keep = [];
            var startup = d.getStartupFile();
            var inInterface = false;
            var interfaceHasBody = false;
            var interfaceHasShutdown = false;
            for (var n = 0; n < startup.length; n++) {
                var line = startup[n];
                if (line.trim() == "" || line.trim() == "!") { continue; }
                if (line.startsWith("version ") || line.startsWith("Building configuration") || line.startsWith("Current configuration")) { continue; }
                // hardware serial number record, not configuration
                if (line.startsWith("license udi ")) { continue; }
                // a running-config omits "no shutdown", but a new device starts with ports shut: add it back
                if (inInterface && !line.startsWith(" ")) {
                    if (interfaceHasBody && !interfaceHasShutdown) { keep.push(" no shutdown"); }
                    inInterface = false;
                }
                if (line.startsWith("interface ")) {
                    inInterface = true;
                    interfaceHasBody = false;
                    interfaceHasShutdown = false;
                } else if (inInterface) {
                    interfaceHasBody = true;
                    if (line.trim() == "shutdown") { interfaceHasShutdown = true; }
                }
                keep.push(line);
            }
            // drop interface stanzas with no body: replaying them changes nothing
            var trimmed = [];
            for (var k = 0; k < keep.length; k++) {
                var nextLine = keep[k + 1];
                if (keep[k].startsWith("interface ") && (nextLine === undefined || !nextLine.startsWith(" "))) { continue; }
                trimmed.push(keep[k]);
            }
            // send commands without the show-run indentation, as hand-written scripts do
            for (var t = 0; t < trimmed.length; t++) { trimmed[t] = trimmed[t].trim(); }
            configLines.push("configureIosDevice(" + JSON.stringify(name) + ", " + JSON.stringify(trimmed.join("\n")) + ");");
        }

        if (type == 8 || type == 9) {
            var pcPort = d.getPort("FastEthernet0");
            if (pcPort.isDhcpClientOn()) {
                configLines.push("configurePcIp(" + JSON.stringify(name) + ", true);");
            } else if (pcPort.getIpAddress() && pcPort.getIpAddress() != "0.0.0.0") {
                var gateway = "";
                try { gateway = String(d.getProcess("HostIpProcess").getDefaultGateway()); } catch (e) { gateway = ""; }
                var hasGateway = gateway && gateway != "0.0.0.0" && gateway != "undefined";
                var dns = "";
                try { dns = String(d.getProcess("DnsClient").getServerIp()); } catch (e) { dns = ""; }
                var hasDns = dns && dns != "0.0.0.0" && dns != "undefined";
                // configurePcIp takes DNS after the gateway: pass an empty gateway when only DNS is set
                var extraArgs = "";
                if (hasGateway || hasDns) { extraArgs += ", " + JSON.stringify(hasGateway ? gateway : ""); }
                if (hasDns) { extraArgs += ", " + JSON.stringify(dns); }
                configLines.push("configurePcIp(" + JSON.stringify(name) + ", false, " + JSON.stringify(String(pcPort.getIpAddress())) +
                    ", " + JSON.stringify(String(pcPort.getSubnetMask())) + extraArgs + ");");
            }

            if (pcPort.isIpv6Enabled()) {
                if (pcPort.isIpv6AddressAutoConfig()) {
                    configLines.push("configurePcIpv6(" + JSON.stringify(name) + ", true);");
                } else {
                    var v6addresses = pcPort.getIpv6Addresses();
                    for (var a = 0; a < v6addresses.length; a++) {
                        var v6 = String(v6addresses[a].address);
                        if (v6.toLowerCase().startsWith("fe80")) { continue; }
                        configLines.push("configurePcIpv6(" + JSON.stringify(name) + ", false, " + JSON.stringify(v6) + ", " + v6addresses[a].prefix + ");");
                    }
                }
            }
        }
    }

    var header = "/* Exported by PTBuilder. IPv6 DNS servers are not exported. Modules are exported for routers and switches only. */";
    return [header].concat(deviceLines, moduleLines, linkLines, configLines).join("\n");
}

var deviceTypes = {
    router: 0,
    switch: 1,
    cloud: 2,
    bridge: 3,
    hub: 4,
    repeater: 5,
    coaxialsplitter: 6,
    accesspoint: 7,
    pc: 8,
    server: 9,
    printer: 10,
    wirelessrouter: 11,
    ipphone: 12,
    dslmodem: 13,
    cablemodem: 14,
    remotenetwork: 15,
    multilayerswitch: 16,
    laptop: 17,
    tabletpc: 18,
    pda: 19,
    wirelessenddevice: 20,
    wiredenddevice: 21,
    tv: 22,
    homevoip: 23,
    analogphone: 24,
    multiuser: 25,
    asa: 26,
    ioe: 27,
    homegateway: 28,
    celltower: 29,
    ciscoaccesspoint: 30,
    centralofficeserver: 31,
    embeddedciscoaccesspoint: 32,
    sniffer: 33,
    mcu: 34,
    sbc: 35,
    thing: 36,
    mcucomponent: 37,
    embeddedserver: 38
}

function getDevices(filter = undefined, startsWith = "") {
    // filter can be a string, number or array of strings/numbers (or nothing)
    // For example:
    // "router"
    // 0
    // [switch, router, multilayerswitch]
    // [0, 1, 16]

    if (filter) {
        if (typeof filter == "string") {
            filter = [filter];
        }
        if (typeof filter == "number") {
            filter = [filter];
        }
        for (var i = 0; i < filter.length; i++) {
            if (typeof filter[i] == "string") {
                filter[i] = deviceTypes[filter[i].toLowerCase()];
            }
        }
    }
    var deviceCount = ipc.network().getDeviceCount();
    var devices = [];
    for (var i = 0; i < deviceCount; i++) {
        var device = ipc.network().getDeviceAt(i);
        var deviceName = device.getName();
        var deviceType = device.getType();
        
        if ((!filter || filter.includes(deviceType)) && deviceName.startsWith(startsWith)) {
            devices.push(deviceName);
        }
    }
    return devices;
}