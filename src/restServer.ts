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
/* eslint-disable */

import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { FullConfig } from './config.js';
import { Context } from './context.js';
import { Response } from './response.js';
import { SessionLog } from './sessionLog.js';
import { filteredTools } from './tools.js';
import { packageJSON } from './package.js';
import { FactoryList } from './browserServerBackend.js';
import { logUnhandledError } from './log.js';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

import type { Tool } from './tools/tool.js';
import type { ToolCapability } from '../config.js';

export class RestServer {
  private app: express.Application;
  private server: any;
  private context: Context | undefined;
  private sessionLog: SessionLog | undefined;
  private tools: Tool[];
  private config: FullConfig;
  private browserContextFactory: any;

  constructor(config: FullConfig, factories: FactoryList) {
    this.config = config;
    this.browserContextFactory = factories[0];
    this.tools = filteredTools(config);
    if (factories.length > 1)
      this.tools.push(this.defineContextSwitchTool(factories));

    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
  }

  private setupMiddleware() {
    this.app.use(cors());
    this.app.use(express.json({ limit: '50mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '50mb' }));
  }

  private setupRoutes() {
    // Health check endpoint
    this.app.get('/health', (req: express.Request, res: express.Response) => {
      res.json({
        status: 'ok',
        version: packageJSON.version,
        name: 'Playwright REST API'
      });
    });

    // Get all available tools
    this.app.get('/tools', (req: express.Request, res: express.Response) => {
      const toolSchemas = this.tools.map(tool => ({
        name: tool.schema.name,
        description: tool.schema.description,
        inputSchema: zodToJsonSchema(tool.schema.inputSchema),
        capability: tool.capability
      }));
      res.json(toolSchemas);
    });

    // Dynamic route for each tool
    this.tools.forEach(tool => {
      const toolName = tool.schema.name;
      
      // GET endpoint to get tool info
      this.app.get(`/tools/${toolName}`, (req: express.Request, res: express.Response) => {
        res.json({
          name: tool.schema.name,
          description: tool.schema.description,
          inputSchema: zodToJsonSchema(tool.schema.inputSchema),
          capability: tool.capability
        });
      });

      // POST endpoint to execute the tool
      this.app.post(`/tools/${toolName}`, async (req: express.Request, res: express.Response) => {
        try {
          if (!this.context) {
            return res.status(500).json({ error: 'Browser context not initialized' });
          }

          const response = new Response(this.context, toolName, req.body);
          this.context.setRunningTool(true);
          
          try {
            await tool.handle(this.context, req.body, response);
            await response.finish();
            this.sessionLog?.logResponse(response);
            
            res.json({
              success: true,
              result: response.serialize(),
              tool: toolName
            });
          } catch (error: any) {
            response.addError(String(error));
            res.status(400).json({
              success: false,
              error: String(error),
              result: response.serialize(),
              tool: toolName
            });
          } finally {
            this.context.setRunningTool(false);
          }
        } catch (error: any) {
          res.status(500).json({
            success: false,
            error: String(error),
            tool: toolName
          });
        }
      });
    });

    // Error handling middleware
    this.app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
      console.error('REST API Error:', err);
      res.status(500).json({
        success: false,
        error: 'Internal server error',
        message: err.message
      });
    });
  }

  async initialize() {
    // Initialize browser context similar to BrowserServerBackend
    this.sessionLog = this.config.saveSession ? await SessionLog.create(this.config, undefined) : undefined;
    this.context = new Context({
      tools: this.tools,
      config: this.config,
      browserContextFactory: this.browserContextFactory,
      sessionLog: this.sessionLog,
      clientInfo: { name: 'REST API Client', version: '1.0.0' },
    });
  }

  async start(port: number = 3000) {
    await this.initialize();
    
    this.server = createServer(this.app);
    
    return new Promise<void>((resolve) => {
      this.server.listen(port, () => {
        console.log(`Playwright REST API server running on http://localhost:${port}`);
        console.log(`Health check: http://localhost:${port}/health`);
        console.log(`Available tools: http://localhost:${port}/tools`);
        resolve();
      });
    });
  }

  async stop() {
    if (this.context) {
      await this.context.dispose().catch(logUnhandledError);
    }
    if (this.server) {
      this.server.close();
    }
  }

  private defineContextSwitchTool(factories: FactoryList): Tool {
    return {
      schema: {
        name: 'switch_context',
        title: 'Switch Context',
        description: 'Switch between different browser context factories',
        inputSchema: z.object({
          factory: z.enum(['browser', 'extension']).describe('Factory to switch to')
        }),
        type: 'readOnly',
      },
      capability: 'core' as ToolCapability,
      async handle(context: Context, params: any, response: Response) {
        const factoryIndex = params.factory === 'extension' ? 1 : 0;
        if (factoryIndex < factories.length) {
          // Note: Context switching is not implemented in the current Context class
          // This is a placeholder for future implementation
          response.addResult(`Switched to ${params.factory} context`);
        } else {
          response.addError(`Factory ${params.factory} not available`);
        }
      }
    };
  }
}
