import { IDirective, IDirectiveFactory, IAugmentedJQuery } from "angular";
import { parseServerAddressInput, sanitizeServerAddress } from "@shared/server-address";
import html from "./connection-form.template.html";

interface ConnectionFormScope extends angular.IScope {
    server: any;
    btclients: any;
    connecting?: boolean;
    showSubmit?: boolean;
    fieldPrefix: string;
    connectionForm: angular.IFormController;
    large?: boolean;
    submit?: () => void;
    hostLocks: {
        scheme: boolean;
        port: boolean;
    };
    submitForm: () => void;
    setPath: () => void;
    resetPath: () => void;
}

export class ConnectionFormDirective implements IDirective {
    restrict = "E";
    template = html;
    scope = {
        server: "=",
        btclients: "=",
        connecting: "=",
        showSubmit: "=?",
        large: "=?",
        submit: "&?",
    };

    static getInstance(): IDirectiveFactory {
        return () => new ConnectionFormDirective();
    }

    link(scope: ConnectionFormScope, element: IAugmentedJQuery) {
        const focusTimer = window.setTimeout(() => {
            if (!scope.server?.ip || !scope.server?.client) return;
            const password = element[0].querySelector<HTMLInputElement>('input[type="password"]');
            if (password?.offsetParent && (!document.activeElement || document.activeElement === document.body)) password.focus();
        }, 150);
        scope.$on("$destroy", () => window.clearTimeout(focusTimer));
        scope.showSubmit = scope.showSubmit === true;
        scope.fieldPrefix = scope.showSubmit ? "connection" : "settings-connection";
        scope.large = scope.large === true;
        scope.hostLocks = { scheme: false, port: false };

        function syncHostFields() {
            const parsed = parseServerAddressInput(scope.server?.ip, scope.server?.proto);

            scope.hostLocks.scheme = parsed.hasExplicitProtocol;
            if (parsed.protocol) {
                scope.server.proto = parsed.protocol;
            }

            scope.hostLocks.port = parsed.hasExplicitPort;
            if (parsed.port !== undefined) {
                scope.server.port = parsed.port;
            }

        }

        scope.submitForm = () => {
            if (!scope.submit || scope.connecting || scope.connectionForm.$invalid ||
                !scope.server?.proto || !scope.btclients[scope.server.client]) return;
            Object.assign(scope.server, sanitizeServerAddress(scope.server));
            scope.submit();
        };

        scope.setPath = () => {
            if (scope.server?.client) {
                scope.resetPath();
                const defaultPort = scope.btclients[scope.server.client]?.defaultPort;
                if (defaultPort && !scope.connectionForm.port.$dirty) scope.server.port = defaultPort;
                syncHostFields();
            }
        };

        scope.resetPath = () => {
            scope.server.setPath();
        };

        scope.$watch("server", () => {
            scope.connectionForm.$setPristine();
            scope.connectionForm.$setUntouched();
        });
        scope.$watch("server.ip", syncHostFields);
    }
}
