services = function (deviceName) {
    var device = ipc.network().getDevice(deviceName);
    return {
        DhcpServer(interface = "FastEthernet0") {
            var dhcpServerProcess = device.getProcess("DhcpServerMain").getDhcpServerProcessByPortName(interface);
            return {
                setEnable(state = true) {
                    dhcpServerProcess.setEnable(state);
                },
                addNewPool(poolName = "Pool1", gateway = "192.168.0.1", startIP = "192.168.0.10", subnet = "255.255.255.0", maxUsers = 200, tftpServerIp = "0.0.0.0", wlcIp = "0.0.0.0") {
                    dhcpServerProcess.addNewPool(poolName, gateway, startIP, endIP, subnet, maxUsers, tftpServerIp, wlcIp);
                },
                removePool(poolName = "Pool1") {
                    dhcpServerProcess.removePool(poolName);
                }
            };
        },

        HttpServer() {
            var httpServerProcess = device.getProcess("HttpServer");
            return {
                setEnable(state = true) {
                    httpServerProcess.setEnable(state);
                },
                setPortNumber(port = 80) {
                    httpServerProcess.setPortNumber(port);
                }
            };
        },

        HttpsServer() {
            var httpsServerProcess = device.getProcess("HttpsServer");
            return {
                setEnable(state = true) {
                    httpsServerProcess.setEnable(state);
                },
                setPortNumber(port = 80) {
                    httpsServerProcess.setPortNumber(port);
                }
            };
        }
    };
};
