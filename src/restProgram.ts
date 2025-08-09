/**
* Copyright (c) Microsoft Corporation.
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
* http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/

import dotenv from 'dotenv';
import { RestServer } from './restServer.js';
import { contextFactory } from './browserContextFactory.js';
import { createExtensionContextFactory } from './extension/main.js';
import { FactoryList } from './browserServerBackend.js';
import { Context } from './context.js';
import { FullConfig } from './config.js';

dotenv.config();

async function startServer() {
    setupExitWatchdog();
    
    const config: FullConfig =  {
        browser: {
            browserName: 'chromium',
            isolated: false,
            userDataDir: '',
            launchOptions: {},
            contextOptions: {},
            cdpEndpoint: process.env.CDP_ENDPOINT,
        },
        server: {
            host: '0.0.0.0',
            port: parseInt(process.env.PORT || '3000', 10),
        },
        capabilities: [],
        network: {
            allowedOrigins: [],
            blockedOrigins: [],
        },
        saveSession: false,
        saveTrace: false,
        outputDir: '',
        imageResponses: 'allow',
    },;
    const browserContextFactory = contextFactory(config);
    const factories: FactoryList = [browserContextFactory];
    
    const restServer = new RestServer(config, factories);
    
    try {
        await restServer.start(config.server.port);
        
        // Keep the process running
        process.on('SIGINT', async () => {
            // eslint-disable-next-line no-console
            console.log('\nShutting down REST API server...');
            await restServer.stop();
            process.exit(0);
        });
        
        process.on('SIGTERM', async () => {
            // eslint-disable-next-line no-console
            console.log('\nShutting down REST API server...');
            await restServer.stop();
            process.exit(0);
        });
        
    } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Failed to start REST API server:', error);
        process.exit(1);
    }
});
}

function setupExitWatchdog() {
    let isExiting = false;
    const handleExit = async () => {
        if (isExiting)
            return;
        isExiting = true;
        setTimeout(() => process.exit(0), 15000);
        await Context.disposeAll();
        process.exit(0);
    };
    
    process.stdin.on('close', handleExit);
    process.on('SIGINT', handleExit);
    process.on('SIGTERM', handleExit);
}

startServer();
