import { browser } from '@wdio/globals'
import { fileURLToPath } from 'node:url'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import electronBinary from 'electron'
import { TEST_CLIENTS } from './test/clients'
import ElectorrentTestService from './test/framework/service'
import ElectorrentSpecReporter from './test/framework/spec-reporter'

process.env.NODE_ENV = 'test'
delete process.env.ELECTRON_RUN_AS_NODE

const standardSpecs = [
    'test/specs/standard/**/*.spec.ts',
]
const useDistribution = process.argv.includes('--dist')
const useHeadless = process.argv.includes('--headless')
const concurrency = process.argv.includes('--parallel') ? 4 : 1

function requestedClients() {
    return process.argv.flatMap((argument, index, arguments_) => {
        if (argument === '--client') {
            return arguments_[index + 1] ? [arguments_[index + 1]] : []
        }
        return argument.startsWith('--client=') ? [argument.slice('--client='.length)] : []
    })
}

const selectedClientKeys = requestedClients()
const unknownClientKeys = selectedClientKeys.filter((client) => !(client in TEST_CLIENTS))

if (unknownClientKeys.length) {
    throw new Error(`Unknown test client(s): ${unknownClientKeys.join(', ')}`)
}

const selectedClients = selectedClientKeys.length
    ? selectedClientKeys.map((key) => TEST_CLIENTS[key as keyof typeof TEST_CLIENTS])
    : Object.values(TEST_CLIENTS)
const workerClientLabels = new Map<string, string>()
const specReporterPath = fileURLToPath(new URL('./test/framework/spec-reporter.ts', import.meta.url))

function electronCapability(client: (typeof selectedClients)[number]): WebdriverIO.Capabilities {
    return {
        browserName: 'electron',
        pageLoadStrategy: 'eager',
        'wdio:maxInstances': client.fixture ? concurrency : 1,
        'wdio:specs': client.specs ?? standardSpecs,
        'electorrent:client': client,
        'wdio:electronServiceOptions': {
            ...(process.env.ELECTORRENT_TEST_BINARY
                ? { appBinaryPath: path.resolve(process.env.ELECTORRENT_TEST_BINARY) }
                : useDistribution ? {} : { appBinaryPath: electronBinary as unknown as string }),
            appArgs: [
                ...(useDistribution ? [] : [`--app=${process.env.ELECTORRENT_TEST_APP || path.resolve('.')}`]),
                '--test',
                // Tests must not open a real GitHub update dialog mid-workflow.
                '-d',
                ...(client.appArgs ?? []),
                ...(process.argv.includes('--force-title-bar-menu') ? ['--force-title-bar-menu'] : []),
                ...(process.env.ELECTORRENT_TEST_UPDATE_URL ? ['-d', `--update-url=${process.env.ELECTORRENT_TEST_UPDATE_URL}`] : []),
                ...(useHeadless ? ['--headless'] : []),
            ],
        },
        'goog:chromeOptions': {
            ...(process.env.ELECTORRENT_TEST_LAUNCHER ? { binary: process.env.ELECTORRENT_TEST_LAUNCHER } : {}),
            args: [
                '--no-sandbox',
                '--disable-dev-shm-usage',
            ],
        },
        'goog:loggingPrefs': {
            browser: 'ALL',
        },
    } as WebdriverIO.Capabilities
}

function clientLabel(capabilities: WebdriverIO.Capabilities) {
    return (capabilities['electorrent:client'] as { key?: string } | undefined)?.key ?? 'unknown client'
}

let testElectronPid: number | undefined

async function quitElectronApp() {
    if (!testElectronPid) return
    // Only terminate the process identified through this test session's bridge.
    // An inspector request during shutdown can wait forever after app.quit().
    try {
        process.kill(testElectronPid, 'SIGTERM')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
    testElectronPid = undefined
}

export const config: WebdriverIO.Config = {
    //
    // ====================
    // Runner Configuration
    // ====================
    // WebdriverIO supports running e2e tests as well as unit and component tests.
    runner: 'local',
    autoXvfb: true,
    tsConfigPath: './test/tsconfig.json',

    //
    // ==================
    // Specify Test Files
    // ==================
    // Define which test specs should run. The pattern is relative to the directory
    // of the configuration file being run.
    //
    // The specs are defined as an array of spec files (optionally using wildcards
    // that will be expanded). The test for each spec file will be run in a separate
    // worker process. In order to have a group of spec files run in the same worker
    // process simply enclose them in an array within the specs array.
    //
    // The path of the spec files will be resolved relative from the directory of
    // of the config file unless it's absolute.
    //
    specs: standardSpecs,
    // Patterns to exclude.
    exclude: [
        // 'path/to/excluded/files'
    ],

    //
    // ============
    // Capabilities
    // ============
    // Define your capabilities here. WebdriverIO can run multiple capabilities at the same
    // time. Depending on the number of capabilities, WebdriverIO launches several test
    // sessions. Within your capabilities you can overwrite the spec and exclude options in
    // order to group specific specs to a specific capability.
    //
    // First, you can define how many instances should be started at the same time. Let's
    // say you have 3 different capabilities (Chrome, Firefox, and Safari) and you have
    // set maxInstances to 1; wdio will spawn 3 processes. Therefore, if you have 10 spec
    // files and you set maxInstances to 10, all spec files will get tested at the same time
    // and 30 processes will get spawned. The property handles how many capabilities
    // from the same test should run tests.
    //
    maxInstances: 4,
    maxInstancesPerCapability: concurrency,
    //
    // If you have trouble getting all important capabilities together, check out the
    // Sauce Labs platform configurator - a great tool to configure your capabilities:
    // https://saucelabs.com/platform/platform-configurator
    //
    capabilities: selectedClients.map(electronCapability),

    //
    // ===================
    // Test Configurations
    // ===================
    // Define all options that are relevant for the WebdriverIO instance here
    //
    // Level of logging verbosity: trace | debug | info | warn | error | silent
    logLevel: 'error',
    //
    // Set specific log levels per logger
    // loggers:
    // - webdriver, webdriverio
    // - @wdio/browserstack-service, @wdio/lighthouse-service, @wdio/sauce-service
    // - @wdio/mocha-framework, @wdio/jasmine-framework
    // - @wdio/local-runner
    // - @wdio/sumologic-reporter
    // - @wdio/cli, @wdio/config, @wdio/utils
    // Level of logging verbosity: trace | debug | info | warn | error | silent
    // logLevels: {
    //     webdriver: 'info',
    //     '@wdio/appium-service': 'info'
    // },
    //
    // If you only want to run your tests until a specific amount of tests have failed use
    // bail (default is 0 - don't bail, run all tests).
    bail: 0,
    //
    // Set a base URL in order to shorten url command calls. If your `url` parameter starts
    // with `/`, the base url gets prepended, not including the path portion of your baseUrl.
    // If your `url` parameter starts without a scheme or `/` (like `some/path`), the base url
    // gets prepended directly.
    // baseUrl: 'http://localhost:8080',
    //
    // Default timeout for all waitFor* commands.
    waitforTimeout: 10_000,
    //
    // Default timeout in milliseconds for request
    // if browser driver or grid doesn't send response
    connectionRetryTimeout: 30_000,
    //
    // Default request retries count
    connectionRetryCount: 1,
    //
    // Test runner services
    // Services take over a specific job you don't want to take care of. They enhance
    // your test setup with almost no effort. Unlike plugins, they don't add new
    // commands. Instead, they hook themselves up into the test process.
    services: [
        ['electron', {
            captureMainProcessLogs: true,
            captureRendererLogs: true,
            mainProcessLogLevel: 'info',
            rendererLogLevel: 'info'
        }],
        [ElectorrentTestService, {}]
    ],

    // Framework you want to run your specs with.
    // The following are supported: Mocha, Jasmine, and Cucumber
    // see also: https://webdriver.io/docs/frameworks
    //
    // Make sure you have the wdio adapter package for the specific framework installed
    // before running any tests.
    framework: 'mocha',

    //
    // The number of times to retry the entire specfile when it fails as a whole
    specFileRetries: 0,
    //
    // Delay in seconds between the spec file retry attempts
    specFileRetriesDelay: 3,
    //
    // Whether or not retried spec files should be retried immediately or deferred to the end of the queue
    // specFileRetriesDeferred: false,
    //
    // Test reporter for stdout.
    // The only one supported by default is 'dot'
    // see also: https://webdriver.io/docs/dot-reporter
    reporters: [[ElectorrentSpecReporter, {
        realtimeReporting: false,
    }]],

    // Options to be passed to Mocha.
    // See the full list at http://mochajs.org/
    mochaOpts: {
        ui: 'bdd',
        timeout: 60000,
    },

    //
    // =====
    // Hooks
    // =====
    // WebdriverIO provides several hooks you can use to interfere with the test process in order to enhance
    // it and to build services around it. You can either apply a single function or an array of
    // methods to it. If one of them returns with a promise, WebdriverIO will wait until that promise got
    // resolved to continue.
    /**
     * Gets executed once before all workers get launched.
     * @param {object} config wdio configuration object
     * @param {Array.<Object>} capabilities list of capabilities details
     */
    // onPrepare: function (config, capabilities) {
    // },
    /**
     * Gets executed before a worker process is spawned and can be used to initialize specific service
     * for that worker as well as modify runtime environments in an async fashion.
     * @param  {string} cid      capability id (e.g 0-0)
     * @param  {object} caps     object containing capabilities for session that will be spawn in the worker
     * @param  {object} specs    specs to be run in the worker process
     * @param  {object} args     object that will be merged with the main configuration once worker is initialized
     * @param  {object} execArgv list of string arguments passed to the worker process
     */
    onWorkerStart: function (cid, caps, specs, args) {
        // Each spec gets a fresh profile; saved connections must not leak between workers.
        const profile = mkdtempSync(path.join(process.env.ELECTORRENT_TEST_TMPDIR || tmpdir(), 'electorrent-test-'))
        const chromeOptions = caps['goog:chromeOptions'] as { args?: string[] }
        chromeOptions.args = (chromeOptions.args ?? []).filter((arg) =>
            !arg.startsWith('--test-user-data-dir=') && !arg.startsWith('--user-data-dir='))
        chromeOptions.args.push(`--test-user-data-dir=${profile}`, `--user-data-dir=${profile}`)
        const label = clientLabel(caps)
        workerClientLabels.set(cid, label)
        args.reporters = [[specReporterPath, {
            clientLabel: label,
            realtimeReporting: false,
        }]]
    },
    /**
     * Gets executed just after a worker process has exited.
     * @param  {string} cid      capability id (e.g 0-0)
     * @param  {number} exitCode 0 - success, 1 - fail
     * @param  {object} specs    specs to be run in the worker process
     * @param  {number} retries  number of retries used
     */
    onWorkerEnd: function (cid, _exitCode, _specs, _retries) {
        workerClientLabels.delete(cid)
    },
    /**
     * Gets executed just before initialising the webdriver session and test framework. It allows you
     * to manipulate configurations depending on the capability or spec.
     * @param {object} config wdio configuration object
     * @param {Array.<Object>} capabilities list of capabilities details
     * @param {Array.<String>} specs List of spec file paths that are to be run
     * @param {string} cid worker id (e.g. 0-0)
     */
    // beforeSession: function (config, capabilities, specs, cid) {
    // },
    /**
     * Gets executed before test execution begins. At this point you can access to all global
     * variables like `browser`. It is the perfect place to define custom commands.
     * @param {Array.<Object>} capabilities list of capabilities details
     * @param {Array.<String>} specs        List of spec file paths that are to be run
     * @param {object}         browser      instance of created browser/device session
     */
    before: async function () {
        await browser.setTimeout({ pageLoad: 30_000 })
        const overwriteBrowserCommand = browser.overwriteCommand as (
            commandName: string,
            customCommand: (...args: unknown[]) => unknown,
            attachToElement?: boolean,
        ) => void

        overwriteBrowserCommand('getWindowRect', async function () {
            // ChromeDriver 148 forwards WebDriver GET /window/rect to the CDP
            // Browser.getWindowForTarget command, which Electron 42 does not expose.
            // Read the Electron BrowserWindow bounds directly instead.
            const bounds = await browser.electron.execute((electron) => {
                const window = electron.BrowserWindow.getFocusedWindow() ?? electron.BrowserWindow.getAllWindows()[0]

                if (window == null) {
                    return null
                }

                return window.getBounds()
            })

            if (bounds == null) {
                throw new Error('Unable to determine Electron window bounds')
            }

            return bounds
        })
    },
    /**
     * Runs before a WebdriverIO command gets executed.
     * @param {string} commandName hook command name
     * @param {Array} args arguments that command would receive
     */
    // beforeCommand: async function (commandName) {
    // },
    /**
     * Hook that gets executed before the suite starts
     * @param {object} suite suite details
     */
    // beforeSuite: function (suite) {
    // },
    /**
     * Function to be executed before a test (in Mocha/Jasmine) starts.
     */
    beforeTest: async function () {
        if (browser.electron && !testElectronPid) {
            testElectronPid = await browser.electron.execute(() => process.pid)
        }
    },
    /**
     * Hook that gets executed _before_ a hook within the suite starts (e.g. runs before calling
     * beforeEach in Mocha)
     */
    beforeHook: async function () {
        if (browser.electron && !testElectronPid) {
            testElectronPid = await browser.electron.execute(() => process.pid)
        }
    },
    /**
     * Hook that gets executed _after_ a hook within the suite starts (e.g. runs after calling
     * afterEach in Mocha)
     */
    // afterHook: function (test, context, { error, result, duration, passed, retries }, hookName) {
    // },
    /**
     * Function to be executed after a test (in Mocha/Jasmine only)
     * @param {object}  test             test object
     * @param {object}  context          scope object the test was executed with
     * @param {Error}   result.error     error object in case the test fails, otherwise `undefined`
     * @param {*}       result.result    return object of test function
     * @param {number}  result.duration  duration of test
     * @param {boolean} result.passed    true if test has passed, otherwise false
     * @param {object}  result.retries   information about spec related retries, e.g. `{ attempts: 0, limit: 0 }`
     */
    // afterTest: function(test, context, { error, result, duration, passed, retries }) {
    // },


    /**
     * Hook that gets executed after the suite has ended
     * @param {object} suite suite details
     */
    // afterSuite: function (suite) {
    // },
    /**
     * Runs after a WebdriverIO command gets executed
     * @param {string} commandName hook command name
     * @param {Array} args arguments that command would receive
     * @param {number} result 0 - command success, 1 - command error
     * @param {object} error error object if any
     */
    // afterCommand: function (commandName, args, result, error) {
    // },
    /**
     * Gets executed after all tests are done. You still have access to all global variables from
     * the test.
     * @param {number} result 0 - test pass, 1 - test fail
     * @param {Array.<Object>} capabilities list of capabilities details
     * @param {Array.<String>} specs List of spec file paths that ran
     */
    after: async function () {
        await quitElectronApp()
    },
    /**
     * Gets executed right after terminating the webdriver session.
     * @param {object} config wdio configuration object
     * @param {Array.<Object>} capabilities list of capabilities details
     * @param {Array.<String>} specs List of spec file paths that ran
     */
    // The after hook closes Electron while its inspector is still connected.
    // Do not send another inspector request after the session has ended.
    /**
     * Gets executed after all workers got shut down and the process is about to exit. An error
     * thrown in the onComplete hook will result in the test run failing.
     * @param {object} exitCode 0 - success, 1 - fail
     * @param {object} config wdio configuration object
     * @param {Array.<Object>} capabilities list of capabilities details
     * @param {<Object>} results object containing test results
     */
    // onComplete: function(exitCode, config, capabilities, results) {
    // },
    /**
    * Gets executed when a refresh happens.
    * @param {string} oldSessionId session ID of the old session
    * @param {string} newSessionId session ID of the new session
    */
    // onReload: function(oldSessionId, newSessionId) {
    // }
    /**
    * Hook that gets executed before a WebdriverIO assertion happens.
    * @param {object} params information about the assertion to be executed
    */
    // beforeAssertion: function(params) {
    // }
    /**
    * Hook that gets executed after a WebdriverIO assertion happened.
    * @param {object} params information about the assertion that was executed, including its results
    */
    // afterAssertion: function(params) {
    // }
}
