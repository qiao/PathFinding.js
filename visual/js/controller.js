/**
 * The visualization controller will works as a state machine.
 * See files under the `doc` folder for transition descriptions.
 * See https://github.com/jakesgordon/javascript-state-machine
 * for the document of the StateMachine module.
 */
var Controller = StateMachine.create({
    initial: 'none',
    events: [
        {
            name: 'init',
            from: 'none',
            to:   'ready'
        },
        {
            name: 'search',
            from: 'starting',
            to:   'searching'
        },
        {
            name: 'pause',
            from: 'searching',
            to:   'paused'
        },
        {
            name: 'finish',
            from: 'searching',
            to:   'finished'
        },
        {
            name: 'resume',
            from: 'paused',
            to:   'searching'
        },
        {
            name: 'cancel',
            from: 'paused',
            to:   'ready'
        },
        {
            name: 'modify',
            from: 'finished',
            to:   'modified'
        },
        {
            name: 'reset',
            from: '*',
            to:   'ready'
        },
        {
            name: 'clear',
            from: ['finished', 'modified'],
            to:   'ready'
        },
        {
            name: 'start',
            from: ['ready', 'modified', 'restarting'],
            to:   'starting'
        },
        {
            name: 'restart',
            from: ['searching', 'finished'],
            to:   'restarting'
        },
        {
            name: 'dragStart',
            from: ['ready', 'finished'],
            to:   'draggingStart'
        },
        {
            name: 'dragEnd',
            from: ['ready', 'finished'],
            to:   'draggingEnd'
        },
        {
            name: 'drawWall',
            from: ['ready', 'finished'],
            to:   'drawingWall'
        },
        {
            name: 'eraseWall',
            from: ['ready', 'finished'],
            to:   'erasingWall'
        },
        {
            name: 'rest',
            from: ['draggingStart', 'draggingEnd', 'drawingWall', 'erasingWall'],
            to  : 'ready'
        },
        // D* Lite: the search is still alive after it has finished.
        // `repair` updates it after the grid or the start has changed,
        // `settle` returns to the finished search if nothing has changed.
        {
            name: 'repair',
            from: ['draggingStart', 'draggingEnd', 'drawingWall', 'erasingWall'],
            to  : 'searching'
        },
        {
            name: 'settle',
            from: ['draggingStart', 'draggingEnd', 'drawingWall', 'erasingWall'],
            to  : 'finished'
        },
    ],
});

$.extend(Controller, {
    gridSize: [64, 36], // number of nodes horizontally and vertically
    operationsPerSecond: 300,
    walkStepsPerSecond: 5, // D* Lite: how fast the agent walks to the goal

    /**
     * Asynchronous transition from `none` state to `ready` state.
     */
    onleavenone: function() {
        var numCols = this.gridSize[0],
            numRows = this.gridSize[1];

        this.grid = new PF.Grid(numCols, numRows);

        View.init({
            numCols: numCols,
            numRows: numRows
        });
        View.generateGrid(function() {
            Controller.setDefaultStartEndPos();
            Controller.bindEvents();
            Controller.transition(); // transit to the next state (ready)
        });

        this.$buttons = $('.control_button');

        this.hookPathFinding();

        return StateMachine.ASYNC;
        // => ready
    },
    ondrawWall: function(event, from, to, gridX, gridY) {
        this.setWalkableAt(gridX, gridY, false);
        // => drawingWall
    },
    oneraseWall: function(event, from, to, gridX, gridY) {
        this.setWalkableAt(gridX, gridY, true);
        // => erasingWall
    },
    onsearch: function(event, from, to) {
        var grid,
            timeStart, timeEnd,
            finder = Panel.getFinder();

        this.endDStar();

        timeStart = window.performance ? performance.now() : Date.now();
        if (finder instanceof PF.DStarLiteFinder) {
            // D* Lite keeps its search, to repair it later
            this.path = this.beginDStar(finder);
        } else {
            grid = this.grid.clone();
            this.path = finder.findPath(
                this.startX, this.startY, this.endX, this.endY, grid
            );
        }
        this.operationCount = this.operations.length;
        timeEnd = window.performance ? performance.now() : Date.now();
        this.timeSpent = (timeEnd - timeStart).toFixed(4);

        this.loop();
        // => searching
    },
    /**
     * D* Lite: the grid or the start has changed after the search has
     * finished. Repair the search and show what the repair has touched.
     */
    onrepair: function(event, from, to) {
        var d = this.dstar,
            timeStart, timeEnd, changes;

        View.clearPath();
        View.fadeRepaired();

        timeStart = window.performance ? performance.now() : Date.now();
        changes = this.syncDStar();
        d.planner.computeShortestPath();
        this.path = d.planner.getPath();
        timeEnd = window.performance ? performance.now() : Date.now();

        this.operationCount = this.operations.length;
        this.timeSpent = (timeEnd - timeStart).toFixed(4);
        this.countDStar(changes > 0);
        d.repairing = true;

        this.loop();
        // => searching
    },
    onrestart: function() {
        this.endDStar();
        // When clearing the colorized nodes, there may be
        // nodes still animating, which is an asynchronous procedure.
        // Therefore, we have to defer the `abort` routine to make sure
        // that all the animations are done by the time we clear the colors.
        // The same reason applies for the `onreset` event handler.
        setTimeout(function() {
            Controller.clearOperations();
            Controller.clearFootprints();
            Controller.start();
        }, View.nodeColorizeEffect.duration * 1.2);
        // => restarting
    },
    onpause: function(event, from, to) {
        // => paused
    },
    onresume: function(event, from, to) {
        this.loop();
        // => searching
    },
    oncancel: function(event, from, to) {
        this.endDStar();
        this.clearOperations();
        this.clearFootprints();
        // => ready
    },
    onfinish: function(event, from, to) {
        if (this.dstar) {
            this.dstar.repairing = false;
        }
        View.showStats({
            pathLength: PF.Util.pathLength(this.path),
            timeSpent:  this.timeSpent,
            operationCount: this.operationCount,
            extra: this.dstar ? this.dstarStats() : null,
        });
        View.drawPath(this.path);
        // => finished
    },
    onclear: function(event, from, to) {
        this.endDStar();
        this.clearOperations();
        this.clearFootprints();
        // => ready
    },
    onmodify: function(event, from, to) {
        // => modified
    },
    onreset: function(event, from, to) {
        this.endDStar();
        setTimeout(function() {
            Controller.clearOperations();
            Controller.clearAll();
            Controller.buildNewGrid();
        }, View.nodeColorizeEffect.duration * 1.2);
        // => ready
    },

    /**
     * Called after every change of state.
     */
    onchangestate: function(event, from, to) {
        this.updateWalkButton();
    },

    /**
     * The following functions are called on entering states.
     */

    onready: function() {
        console.log('=> ready');
        this.setButtonStates({
            id: 1,
            text: 'Start Search',
            enabled: true,
            callback: $.proxy(this.start, this),
        }, {
            id: 2,
            text: 'Pause Search',
            enabled: false,
        }, {
            id: 3,
            text: 'Clear Walls',
            enabled: true,
            callback: $.proxy(this.reset, this),
        });
        // => [starting, draggingStart, draggingEnd, drawingStart, drawingEnd]
    },
    onstarting: function(event, from, to) {
        console.log('=> starting');
        // Clears any existing search progress
        this.clearFootprints();
        this.setButtonStates({
            id: 2,
            enabled: true,
        });
        this.search();
        // => searching
    },
    onsearching: function() {
        console.log('=> searching');
        this.setButtonStates({
            id: 1,
            text: 'Restart Search',
            enabled: true,
            callback: $.proxy(this.restart, this),
        }, {
            id: 2,
            text: 'Pause Search',
            enabled: true,
            callback: $.proxy(this.pause, this),
        });
        // => [paused, finished]
    },
    onpaused: function() {
        console.log('=> paused');
        this.setButtonStates({
            id: 1,
            text: 'Resume Search',
            enabled: true,
            callback: $.proxy(this.resume, this),
        }, {
            id: 2,
            text: 'Cancel Search',
            enabled: true,
            callback: $.proxy(this.cancel, this),
        });
        // => [searching, ready]
    },
    onfinished: function() {
        console.log('=> finished');
        this.setButtonStates({
            id: 1,
            text: 'Restart Search',
            enabled: true,
            callback: $.proxy(this.restart, this),
        }, {
            id: 2,
            text: 'Clear Path',
            enabled: true,
            callback: $.proxy(this.clear, this),
        });
    },
    onmodified: function() {
        console.log('=> modified');
        this.setButtonStates({
            id: 1,
            text: 'Start Search',
            enabled: true,
            callback: $.proxy(this.start, this),
        }, {
            id: 2,
            text: 'Clear Path',
            enabled: true,
            callback: $.proxy(this.clear, this),
        });
    },

    /**
     * Define setters and getters of PF.Node, then we can get the operations
     * of the pathfinding.
     */
    hookPathFinding: function() {

        PF.Node.prototype = {
            get opened() {
                return this._opened;
            },
            set opened(v) {
                this._opened = v;
                Controller.operations.push({
                    x: this.x,
                    y: this.y,
                    attr: 'opened',
                    value: v
                });
            },
            get closed() {
                return this._closed;
            },
            set closed(v) {
                this._closed = v;
                Controller.operations.push({
                    x: this.x,
                    y: this.y,
                    attr: 'closed',
                    value: v
                });
            },
            get tested() {
                return this._tested;
            },
            set tested(v) {
                this._tested = v;
                Controller.operations.push({
                    x: this.x,
                    y: this.y,
                    attr: 'tested',
                    value: v
                });
            },
        };

        this.operations = [];
    },
    bindEvents: function() {
        $('#draw_area').mousedown($.proxy(this.mousedown, this));
        $('#button_walk').click($.proxy(this.toggleWalk, this));
        $(window)
            .mousemove($.proxy(this.mousemove, this))
            .mouseup($.proxy(this.mouseup, this));
    },
    loop: function() {
        var interval = 1000 / this.operationsPerSecond;
        (function loop() {
            if (!Controller.is('searching')) {
                return;
            }
            Controller.step();
            setTimeout(loop, interval);
        })();
    },
    step: function() {
        var operations = this.operations,
            op, isSupported;

        do {
            if (!operations.length) {
                this.finish(); // transit to `finished` state
                return;
            }
            op = operations.shift();
            isSupported = View.supportedOperations.indexOf(op.attr) !== -1;
        } while (!isSupported);

        this.showOperation(op, this.dstar && this.dstar.repairing);
    },
    /**
     * @param {boolean} isRepair Whether the operation belongs to a repair
     *     of a D* Lite search: nodes settled by a repair get their own color.
     */
    showOperation: function(op, isRepair) {
        var attr = op.attr;
        if (isRepair && attr === 'closed' && op.value) {
            attr = 'repaired';
        }
        View.setAttributeAt(op.x, op.y, attr, op.value);
    },
    clearOperations: function() {
        this.operations = [];
    },
    clearFootprints: function() {
        View.clearFootprints();
        View.clearPath();
    },
    clearAll: function() {
        this.clearFootprints();
        View.clearBlockedNodes();
    },
    buildNewGrid: function() {
        this.grid = new PF.Grid(this.gridSize[0], this.gridSize[1]);
    },
    mousedown: function (event) {
        var coord = View.toGridCoordinate(event.pageX, event.pageY),
            gridX = coord[0],
            gridY = coord[1],
            grid  = this.grid;

        if (this.can('dragStart') && this.isStartPos(gridX, gridY)) {
            this.dragStart();
            return;
        }
        if (this.can('dragEnd') && this.isEndPos(gridX, gridY)) {
            this.dragEnd();
            return;
        }
        if (this.can('drawWall') && grid.isWalkableAt(gridX, gridY)) {
            this.drawWall(gridX, gridY);
            return;
        }
        if (this.can('eraseWall') && !grid.isWalkableAt(gridX, gridY)) {
            this.eraseWall(gridX, gridY);
        }
    },
    mousemove: function(event) {
        var coord = View.toGridCoordinate(event.pageX, event.pageY),
            grid = this.grid,
            gridX = coord[0],
            gridY = coord[1];

        if (this.isStartOrEndPos(gridX, gridY)) {
            return;
        }

        switch (this.current) {
        case 'draggingStart':
            if (grid.isWalkableAt(gridX, gridY)) {
                this.setStartPos(gridX, gridY);
            }
            break;
        case 'draggingEnd':
            if (grid.isWalkableAt(gridX, gridY)) {
                this.setEndPos(gridX, gridY);
            }
            break;
        case 'drawingWall':
            this.setWalkableAt(gridX, gridY, false);
            break;
        case 'erasingWall':
            this.setWalkableAt(gridX, gridY, true);
            break;
        }
    },
    mouseup: function(event) {
        var d = Controller.dstar, goalMoved;

        if (!Controller.can('rest')) {
            return;
        }
        if (!d) {
            Controller.rest();
            return;
        }

        // A D* Lite search is alive.
        goalMoved = d.planner.goal.x !== Controller.endX ||
                    d.planner.goal.y !== Controller.endY;
        if (goalMoved) {
            // the one thing D* Lite cannot repair: search again
            Controller.rest();
            Controller.start();
        } else if (!Controller.walking && Controller.dstarHasChanged()) {
            Controller.repair();
        } else {
            // nothing to do, or the walking agent will notice by itself
            Controller.settle();
        }
    },

    /**
     * D* Lite.
     *
     * While `this.dstar` is set, a D* Lite search is alive:
     *   planner   the search (PF.DStarLiteFinder.Planner)
     *   grid      the grid the planner works on. This is what the agent
     *             knows about the map: a copy of the real grid, or, on an
     *             unknown map, only the walls the agent has seen so far.
     */
    beginDStar: function(finder) {
        var opts = Panel.getDStarLiteOptions(),
            d;

        d = this.dstar = {
            finder: finder,
            unknown: opts.unknown,
            sight: opts.sight,
            grid: opts.unknown ?
                new PF.Grid(this.gridSize[0], this.gridSize[1]) :
                this.grid.clone(),
            planner: null,
            repairing: false,
            trail: [[this.startX, this.startY]],
            steps: 0,        // of the last search or repair
            totalSteps: 0,
            astarNodes: null, // what A* would have needed instead
            totalAStarNodes: 0,
        };

        this.syncDStar(); // on an unknown map: look around first
        d.planner = finder.createPlanner(
            this.startX, this.startY, this.endX, this.endY, d.grid
        );
        d.planner.computeShortestPath();
        this.countDStar(true);

        return d.planner.getPath();
    },
    endDStar: function() {
        this.stopWalk();
        if (this.dstar) {
            this.dstar = null;
            View.clearTrail();
            View.clearSeenWalls();
        }
        this.updateWalkButton();
    },
    /**
     * The cells in which the real grid differs from what the agent knows,
     * as far as the agent can tell.
     * @return {Array<Array>} [x, y, walkable]
     */
    dstarChanges: function() {
        var d = this.dstar,
            real = this.grid,
            known = d.grid,
            x0 = 0, y0 = 0,
            x1 = this.gridSize[0] - 1, y1 = this.gridSize[1] - 1,
            x, y, changes = [];

        if (d.unknown) {
            x0 = Math.max(x0, this.startX - d.sight);
            y0 = Math.max(y0, this.startY - d.sight);
            x1 = Math.min(x1, this.startX + d.sight);
            y1 = Math.min(y1, this.startY + d.sight);
        }
        for (y = y0; y <= y1; ++y) {
            for (x = x0; x <= x1; ++x) {
                if (real.isWalkableAt(x, y) !== known.isWalkableAt(x, y)) {
                    changes.push([x, y, real.isWalkableAt(x, y)]);
                }
            }
        }
        return changes;
    },
    dstarHasChanged: function() {
        var planner = this.dstar.planner;
        return planner.start.x !== this.startX ||
               planner.start.y !== this.startY ||
               this.dstarChanges().length > 0;
    },
    /**
     * Tell the planner where the start is and which cells have changed.
     * @return {number} The number of changes.
     */
    syncDStar: function() {
        var d = this.dstar,
            planner = d.planner,
            changes, change, i, count;

        if (planner && (planner.start.x !== this.startX ||
                        planner.start.y !== this.startY)) {
            // the start was dragged somewhere else
            planner.moveStart(this.startX, this.startY);
            d.trail = [[this.startX, this.startY]];
            View.clearTrail();
            d.startJumped = true;
        }

        changes = this.dstarChanges();
        for (i = 0; i < changes.length; ++i) {
            change = changes[i];
            if (planner) {
                planner.setWalkableAt(change[0], change[1], change[2]);
            } else {
                d.grid.setWalkableAt(change[0], change[1], change[2]);
            }
            if (d.unknown && !change[2]) {
                View.setWallSeenAt(change[0], change[1], true);
            }
        }

        count = changes.length + (d.startJumped ? 1 : 0);
        d.startJumped = false;
        return count;
    },
    /**
     * Add up the work of the last search or repair, and, for comparison,
     * the work of an agent that runs A* again whenever something changes.
     * @param {boolean} changed Whether the A* agent would have searched.
     */
    countDStar: function(changed) {
        var d = this.dstar;

        d.steps = d.planner.steps;
        d.totalSteps += d.steps;
        d.astarNodes = changed ? this.countAStarNodes() : null;
        d.totalAStarNodes += d.astarNodes || 0;
    },
    /**
     * The number of nodes A* expands from the start to the goal on the
     * grid as the agent knows it.
     */
    countAStarNodes: function() {
        var d = this.dstar,
            saved = this.operations,
            finder = new PF.AStarFinder({
                diagonalMovement: d.finder.diagonalMovement
            }),
            i, count = 0;

        this.operations = [];
        finder.findPath(
            this.startX, this.startY, this.endX, this.endY, d.grid.clone()
        );
        for (i = 0; i < this.operations.length; ++i) {
            if (this.operations[i].attr === 'closed') {
                ++count;
            }
        }
        this.operations = saved;
        return count;
    },
    dstarStats: function() {
        var d = this.dstar,
            lines = ['D* Lite: ' + d.steps + ' steps'];

        if (d.astarNodes !== null) {
            lines.push('A* from scratch: ' + d.astarNodes + ' nodes');
        }
        lines.push('so far: D* Lite ' + d.totalSteps +
                   ' steps, A* ' + d.totalAStarNodes + ' nodes');
        return lines;
    },

    /**
     * D* Lite: let the agent walk to the goal. It repairs its search on the
     * way, whenever the grid changes or (on an unknown map) it sees a wall.
     */
    toggleWalk: function() {
        if (this.walking) {
            this.stopWalk();
        } else {
            this.startWalk();
        }
    },
    startWalk: function() {
        if (!this.dstar || this.walking) {
            return;
        }
        this.walking = true;
        this.updateWalkButton();
        (function loop() {
            if (!Controller.walking) {
                return;
            }
            Controller.walkStep();
            Controller.walkTimer = setTimeout(
                loop, 1000 / Controller.walkStepsPerSecond
            );
        })();
    },
    stopWalk: function() {
        if (this.walkTimer) {
            clearTimeout(this.walkTimer);
            this.walkTimer = null;
        }
        if (this.walking) {
            this.walking = false;
            this.updateWalkButton();
        }
    },
    walkStep: function() {
        var d = this.dstar,
            state = this.current,
            changes, operations, path, next, lines, i;

        if (!d) {
            this.stopWalk();
            return;
        }
        // not while a repair is being shown or a node is being dragged
        if (state !== 'finished' && state !== 'drawingWall' &&
            state !== 'erasingWall') {
            return;
        }

        changes = this.syncDStar();
        if (changes > 0) {
            View.fadeRepaired();
        }
        d.planner.computeShortestPath();
        this.countDStar(changes > 0);

        // show the repair at once
        operations = this.operations;
        this.operations = [];
        for (i = 0; i < operations.length; ++i) {
            if (View.supportedOperations.indexOf(operations[i].attr) !== -1) {
                this.showOperation(operations[i], changes > 0);
            }
        }

        path = d.planner.getPath();
        lines = this.dstarStats();
        View.clearPath();

        if (!path.length) {
            // wait: maybe somebody opens a way
            this.path = path;
            lines.unshift('no way to the goal');
        } else {
            if (path.length > 1) {
                next = path[1];
                this.setStartPos(next[0], next[1]);
                d.planner.moveStart(next[0], next[1]);
                d.trail.push(next);
                View.drawTrail(d.trail);
                path = path.slice(1);
            }
            this.path = path;
            View.drawPath(path);
            if (path.length === 1) {
                lines = [
                    'arrived',
                    'walked: ' +
                        Math.round(PF.Util.pathLength(d.trail) * 100) / 100,
                    lines[lines.length - 1]
                ];
                this.stopWalk();
            } else {
                lines.unshift(
                    'length: ' +
                        Math.round(PF.Util.pathLength(path) * 100) / 100
                );
            }
        }
        if (changes > 0 || path.length <= 1) {
            View.showStatLines(lines);
        }
    },
    updateWalkButton: function() {
        var $button = $('#button_walk'),
            state = this.current,
            atGoal = this.startX === this.endX && this.startY === this.endY;

        if (!this.dstar) {
            $button.hide();
            return;
        }
        $button.show().text(this.walking ? 'Stop' : 'Walk');
        if (this.walking || (state === 'finished' && !atGoal)) {
            $button.removeAttr('disabled');
        } else {
            $button.attr({ disabled: 'disabled' });
        }
    },
    setButtonStates: function() {
        $.each(arguments, function(i, opt) {
            var $button = Controller.$buttons.eq(opt.id - 1);
            if (opt.text) {
                $button.text(opt.text);
            }
            if (opt.callback) {
                $button
                    .unbind('click')
                    .click(opt.callback);
            }
            if (opt.enabled === undefined) {
                return;
            } else if (opt.enabled) {
                $button.removeAttr('disabled');
            } else {
                $button.attr({ disabled: 'disabled' });
            }
        });
    },
    /**
     * When initializing, this method will be called to set the positions
     * of start node and end node.
     * It will detect user's display size, and compute the best positions.
     */
    setDefaultStartEndPos: function() {
        var width, height,
            marginRight, availWidth,
            centerX, centerY,
            endX, endY,
            nodeSize = View.nodeSize;

        width  = $(window).width();
        height = $(window).height();

        marginRight = $('#algorithm_panel').width();
        availWidth = width - marginRight;

        centerX = Math.ceil(availWidth / 2 / nodeSize);
        centerY = Math.floor(height / 2 / nodeSize);

        this.setStartPos(centerX - 5, centerY);
        this.setEndPos(centerX + 5, centerY);
    },
    setStartPos: function(gridX, gridY) {
        this.startX = gridX;
        this.startY = gridY;
        View.setStartPos(gridX, gridY);
    },
    setEndPos: function(gridX, gridY) {
        this.endX = gridX;
        this.endY = gridY;
        View.setEndPos(gridX, gridY);
    },
    setWalkableAt: function(gridX, gridY, walkable) {
        this.grid.setWalkableAt(gridX, gridY, walkable);
        View.setAttributeAt(gridX, gridY, 'walkable', walkable);
    },
    isStartPos: function(gridX, gridY) {
        return gridX === this.startX && gridY === this.startY;
    },
    isEndPos: function(gridX, gridY) {
        return gridX === this.endX && gridY === this.endY;
    },
    isStartOrEndPos: function(gridX, gridY) {
        return this.isStartPos(gridX, gridY) || this.isEndPos(gridX, gridY);
    },
});
