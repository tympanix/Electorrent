export class WelcomePageController {
    static $inject = ["$scope", "$btclients", "settingsService", "Server"];

    constructor(
        $scope: any,
        $btclients: any,
        settingsService: any,
        Server: any,
    ) {
        $scope.connecting = false;
        $scope.btclients = $btclients;
        $scope.server = new Server("", "http");

        $scope.connect = () => {
            if ($scope.connecting) return;
            $scope.connecting = true;
            $scope.saveError = "";

            settingsService.saveServer($scope.server).then(() => {
                $scope.$emit("connect:server", $scope.server, true);
                $scope.server = new Server("", "http");
            }).catch(() => {
                $scope.saveError = "Couldn’t save this server. Check that Electorrent can write its settings, then try again.";
            }).finally(() => {
                $scope.connecting = false;
                $scope.$applyAsync();
            });
        };

    }
}
