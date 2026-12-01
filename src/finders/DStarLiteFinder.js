var Heuristic        = require('../core/Heuristic');
var DiagonalMovement = require('../core/DiagonalMovement');

/**
 * Two values that differ by less than this are the same distance. Path costs
 * are sums of 1 and SQRT2, and the same sum added up in a different order may
 * differ in its last bit.
 */
var EPSILON = 1e-9;

/**
 * Whether the key [a1, a2] is smaller than the key [b1, b2].
 */
function keyLess(a1, a2, b1, b2) {
    if (a1 < b1 - EPSILON) {
        return true;
    }
    return a1 <= b1 + EPSILON && a2 < b2 - EPSILON;
}

/**
 * The open list of D* Lite: a binary min-heap of nodes ordered by their key
 * [k1, k2]. Every node remembers its position in the heap (`heapIndex`), so
 * that a node can be removed or re-ordered in O(log n).
 * @constructor
 */
function OpenList() {
    this.items = [];
}

OpenList.prototype.empty = function() {
    return this.items.length === 0;
};

OpenList.prototype.top = function() {
    return this.items[0];
};

OpenList.prototype.contains = function(node) {
    return node.heapIndex >= 0;
};

OpenList.prototype.push = function(node) {
    node.heapIndex = this.items.length;
    this.items.push(node);
    this._up(node.heapIndex);
};

OpenList.prototype.remove = function(node) {
    var items = this.items,
        i = node.heapIndex,
        last = items.pop();

    node.heapIndex = -1;
    if (last === node) {
        return;
    }
    items[i] = last;
    last.heapIndex = i;
    this.update(last);
};

/**
 * Restore the heap order after the key of the node has changed.
 */
OpenList.prototype.update = function(node) {
    this._up(node.heapIndex);
    this._down(node.heapIndex);
};

/**
 * The order of the heap has to be the order the search uses to decide when
 * it is done. Comparing exactly here lets a node hide behind another one
 * whose first key component is smaller by a rounding error only.
 */
OpenList.prototype._less = function(a, b) {
    return keyLess(a.k1, a.k2, b.k1, b.k2);
};

OpenList.prototype._swap = function(i, j) {
    var items = this.items, tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
    items[i].heapIndex = i;
    items[j].heapIndex = j;
};

OpenList.prototype._up = function(i) {
    var parent;
    while (i > 0) {
        parent = (i - 1) >> 1;
        if (!this._less(this.items[i], this.items[parent])) {
            break;
        }
        this._swap(i, parent);
        i = parent;
    }
};

OpenList.prototype._down = function(i) {
    var items = this.items, n = items.length, left, right, smallest;
    while (true) {
        left = 2 * i + 1;
        right = left + 1;
        smallest = i;
        if (left < n && this._less(items[left], items[smallest])) {
            smallest = left;
        }
        if (right < n && this._less(items[right], items[smallest])) {
            smallest = right;
        }
        if (smallest === i) {
            break;
        }
        this._swap(i, smallest);
        i = smallest;
    }
};


/**
 * A D* Lite search that stays alive: it searches from the goal towards the
 * start, keeps its results, and repairs them when cells are blocked or
 * cleared or when the start moves, instead of searching again.
 *
 * Every node carries two numbers. `g` is the distance to the goal the search
 * has settled on, `rhs` is what its neighbors say the distance should be
 * (the smallest `cost + g` over all neighbors). A node whose two numbers
 * agree is consistent. All others wait in the open list, and only they
 * cause work.
 *
 * For the visualization the planner sets the following attributes:
 *   node.opened = true   the node has entered the open list
 *   node.opened = false  the node has left the open list without a distance
 *   node.closed = true   the node is settled: g equals rhs
 *   node.closed = false  the node has lost its way (g raised to Infinity)
 *
 * The planner writes into the nodes of the grid it is given, and the grid
 * has to be changed through `planner.setWalkableAt()` from then on. Pass a
 * clone if the original grid is used elsewhere.
 *
 * @constructor
 * @param {DStarLiteFinder} finder The finder that holds the options.
 * @param {number} startX
 * @param {number} startY
 * @param {number} endX
 * @param {number} endY
 * @param {Grid} grid
 */
function DStarLitePlanner(finder, startX, startY, endX, endY, grid) {
    var x, y, node;

    this.grid = grid;
    this.heuristic = finder.heuristic;
    this.diagonalMovement = finder.diagonalMovement;

    this.start = grid.getNodeAt(startX, startY);
    this.goal = grid.getNodeAt(endX, endY);

    /**
     * The start node the keys in the open list were calculated for, and what
     * the start has moved since then (the paper's `s_last` and `k_m`).
     */
    this.last = this.start;
    this.km = 0;

    this.open = new OpenList();

    /**
     * The number of nodes taken from the open list by the last call of
     * computeShortestPath(), and by all calls so far.
     * @type number
     */
    this.steps = 0;
    this.totalSteps = 0;

    for (y = 0; y < grid.height; ++y) {
        for (x = 0; x < grid.width; ++x) {
            node = grid.getNodeAt(x, y);
            node.g = Infinity;
            node.rhs = Infinity;
            node.heapIndex = -1;
        }
    }

    this.goal.rhs = 0;
    this._calculateKey(this.goal);
    this.open.push(this.goal);
    this.goal.opened = true;
}

DStarLitePlanner.prototype._h = function(node) {
    return this.heuristic(
        Math.abs(node.x - this.start.x), Math.abs(node.y - this.start.y)
    );
};

DStarLitePlanner.prototype._calculateKey = function(node) {
    var m = Math.min(node.g, node.rhs);
    node.k1 = m + this._h(node) + this.km;
    node.k2 = m;
};

DStarLitePlanner.prototype._consistent = function(node) {
    return node.g === node.rhs || Math.abs(node.g - node.rhs) < EPSILON;
};

/**
 * Take a move of the start into account: all keys in the open list were
 * calculated for the old start. Instead of calculating them again, every
 * new key gets the moved distance on top (`km`).
 */
DStarLitePlanner.prototype._syncStart = function() {
    if (this.last === this.start) {
        return;
    }
    this.km += this.heuristic(
        Math.abs(this.last.x - this.start.x),
        Math.abs(this.last.y - this.start.y)
    );
    this.last = this.start;
};

/**
 * Ask the neighbors of the node again how far it is to the goal, and put the
 * node into the open list if the answer differs from its `g`.
 */
DStarLitePlanner.prototype._updateVertex = function(node) {
    var neighbors, neighbor, i, cost, rhs,
        open = this.open,
        wasOpen = open.contains(node);

    if (node !== this.goal) {
        rhs = Infinity;
        if (node.walkable) {
            neighbors = this.grid.getNeighbors(node, this.diagonalMovement);
            for (i = 0; i < neighbors.length; ++i) {
                neighbor = neighbors[i];
                cost = (neighbor.x === node.x || neighbor.y === node.y) ?
                    1 : Math.SQRT2;
                if (cost + neighbor.g < rhs) {
                    rhs = cost + neighbor.g;
                }
            }
        }
        node.rhs = rhs;
    }

    if (!this._consistent(node)) {
        this._calculateKey(node);
        if (wasOpen) {
            open.update(node);
        } else {
            open.push(node);
            node.opened = true;
        }
    } else if (wasOpen) {
        open.remove(node);
        if (node.g < Infinity) {
            node.closed = true;
        } else {
            node.opened = false;
        }
    }
};

/**
 * Work on the open list until the start node is settled and no node that
 * could still improve its distance is waiting.
 * @return {number} The number of nodes taken from the open list.
 */
DStarLitePlanner.prototype.computeShortestPath = function() {
    var open = this.open,
        start, node, neighbors, i, m, k1, k2,
        steps = 0,
        maxSteps = 100 * this.grid.width * this.grid.height;

    this._syncStart();
    start = this.start;

    while (!open.empty() && steps < maxSteps) {
        node = open.top();

        // the key of the start node
        m = Math.min(start.g, start.rhs);
        if (!keyLess(node.k1, node.k2, m + this.km, m) &&
            this._consistent(start)) {
            break;
        }
        ++steps;

        // the key this node would get now
        m = Math.min(node.g, node.rhs);
        k1 = m + this._h(node) + this.km;
        k2 = m;

        if (keyLess(node.k1, node.k2, k1, k2)) {
            // the key is out of date because the start has moved
            node.k1 = k1;
            node.k2 = k2;
            open.update(node);
        } else if (node.g > node.rhs) {
            // a shorter way: settle the node and tell its neighbors
            node.g = node.rhs;
            open.remove(node);
            node.closed = true;
            neighbors = this.grid.getNeighbors(node, this.diagonalMovement);
            for (i = 0; i < neighbors.length; ++i) {
                this._updateVertex(neighbors[i]);
            }
        } else {
            // its way is gone: forget the distance, then ask again
            node.g = Infinity;
            node.closed = false;
            neighbors = this.grid.getNeighbors(node, this.diagonalMovement);
            for (i = 0; i < neighbors.length; ++i) {
                this._updateVertex(neighbors[i]);
            }
            this._updateVertex(node);
        }
    }

    this.steps = steps;
    this.totalSteps += steps;
    return steps;
};

/**
 * Block or clear a cell. Call computeShortestPath() afterwards (once, after
 * all changes) to repair the search.
 * @param {number} x
 * @param {number} y
 * @param {boolean} walkable
 * @return {boolean} Whether the cell has changed.
 */
DStarLitePlanner.prototype.setWalkableAt = function(x, y, walkable) {
    var grid = this.grid, dx, dy;

    if (grid.getNodeAt(x, y).walkable === walkable) {
        return false;
    }
    this._syncStart();
    grid.setWalkableAt(x, y, walkable);

    // The edges that change all start at the cell itself or at one of its
    // eight neighbors (a wall also decides whether its corners can be cut).
    for (dy = -1; dy <= 1; ++dy) {
        for (dx = -1; dx <= 1; ++dx) {
            if (grid.isInside(x + dx, y + dy)) {
                this._updateVertex(grid.getNodeAt(x + dx, y + dy));
            }
        }
    }
    return true;
};

/**
 * Move the start, e.g. because the agent has taken a step on its path.
 * @param {number} x
 * @param {number} y
 */
DStarLitePlanner.prototype.moveStart = function(x, y) {
    this.start = this.grid.getNodeAt(x, y);
};

/**
 * The distance from the start to the goal (Infinity if there is no path).
 * Only valid after computeShortestPath().
 * @return {number}
 */
DStarLitePlanner.prototype.distance = function() {
    return this.start.g;
};

/**
 * Read the path from the start to the goal off the distances: from every
 * node, go to the neighbor from which it is the shortest way to the goal.
 * Only valid after computeShortestPath().
 * @return {Array<Array<number>>} The path, including both start and
 *     end positions, or an empty array if there is no path.
 */
DStarLitePlanner.prototype.getPath = function() {
    var node = this.start,
        path = [[node.x, node.y]],
        maxLength = this.grid.width * this.grid.height,
        neighbors, neighbor, best, bestCost, cost, i;

    if (node.g === Infinity || !node.walkable) {
        return [];
    }

    while (node !== this.goal) {
        neighbors = this.grid.getNeighbors(node, this.diagonalMovement);
        best = null;
        bestCost = Infinity;
        for (i = 0; i < neighbors.length; ++i) {
            neighbor = neighbors[i];
            cost = ((neighbor.x === node.x || neighbor.y === node.y) ?
                1 : Math.SQRT2) + neighbor.g;
            if (cost < bestCost - EPSILON) {
                best = neighbor;
                bestCost = cost;
            }
        }
        if (!best || path.length > maxLength) {
            return [];
        }
        node = best;
        path.push([node.x, node.y]);
    }

    return path;
};


/**
 * D* Lite path-finder (S. Koenig and M. Likhachev, 2002).
 *
 * `findPath()` runs one search like the other finders. The reason to use
 * D* Lite is `createPlanner()`: it returns a search that can be repaired
 * after the grid has changed or the start has moved.
 *
 * @constructor
 * @param {Object} opt
 * @param {boolean} opt.allowDiagonal Whether diagonal movement is allowed.
 *     Deprecated, use diagonalMovement instead.
 * @param {boolean} opt.dontCrossCorners Disallow diagonal movement touching
 *     block corners. Deprecated, use diagonalMovement instead.
 * @param {DiagonalMovement} opt.diagonalMovement Allowed diagonal movement.
 * @param {function} opt.heuristic Heuristic function to estimate the distance
 *     (defaults to manhattan, or to octile if diagonal movement is allowed).
 *     D* Lite needs a consistent heuristic: manhattan is only valid without
 *     diagonal movement.
 */
function DStarLiteFinder(opt) {
    opt = opt || {};
    this.allowDiagonal = opt.allowDiagonal;
    this.dontCrossCorners = opt.dontCrossCorners;
    this.diagonalMovement = opt.diagonalMovement;

    if (!this.diagonalMovement) {
        if (!this.allowDiagonal) {
            this.diagonalMovement = DiagonalMovement.Never;
        } else {
            if (this.dontCrossCorners) {
                this.diagonalMovement = DiagonalMovement.OnlyWhenNoObstacles;
            } else {
                this.diagonalMovement = DiagonalMovement.IfAtMostOneObstacle;
            }
        }
    }

    if (this.diagonalMovement === DiagonalMovement.Never) {
        this.heuristic = opt.heuristic || Heuristic.manhattan;
    } else {
        this.heuristic = opt.heuristic || Heuristic.octile;
    }
}

/**
 * Create a search that can be repaired.
 * NOTE: the planner keeps and changes the grid. Pass a clone if the grid is
 * used elsewhere.
 * @return {DStarLitePlanner}
 */
DStarLiteFinder.prototype.createPlanner = function(startX, startY, endX, endY, grid) {
    return new DStarLitePlanner(this, startX, startY, endX, endY, grid);
};

/**
 * Find and return the the path.
 * @return {Array<Array<number>>} The path, including both start and
 *     end positions.
 */
DStarLiteFinder.prototype.findPath = function(startX, startY, endX, endY, grid) {
    var planner = this.createPlanner(startX, startY, endX, endY, grid);
    planner.computeShortestPath();
    return planner.getPath();
};

DStarLiteFinder.Planner = DStarLitePlanner;

module.exports = DStarLiteFinder;
