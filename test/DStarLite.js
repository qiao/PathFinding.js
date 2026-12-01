var PF = require('..');

/**
 * Tests for the part of D* Lite the other finders do not have: a search
 * that is repaired after the grid has changed or the start has moved.
 * After every change the repaired search has to find a path of the same
 * length as A* does from scratch.
 */

// a small deterministic random number generator, so that failures repeat
function random(seed) {
    var state = seed;
    return function(n) {
        state = (state * 1664525 + 1013904223) % 4294967296;
        return Math.floor(state / 4294967296 * n);
    };
}

function randomMatrix(rand, width, height, percentBlocked) {
    var x, y, row, matrix = [];
    for (y = 0; y < height; ++y) {
        row = [];
        for (x = 0; x < width; ++x) {
            row.push(rand(100) < percentBlocked ? 1 : 0);
        }
        matrix.push(row);
    }
    return matrix;
}

function checkAgainstAStar(planner, astar, matrix, sx, sy, ex, ey) {
    var expected = astar.findPath(sx, sy, ex, ey, new PF.Grid(matrix)),
        path = planner.getPath(),
        i, dx, dy;

    if (!expected.length) {
        path.length.should.equal(0);
        return;
    }
    path.length.should.be.above(0);
    path[0].should.eql([sx, sy]);
    path[path.length - 1].should.eql([ex, ey]);
    for (i = 0; i < path.length; ++i) {
        matrix[path[i][1]][path[i][0]].should.equal(0);
        if (i > 0) {
            dx = Math.abs(path[i][0] - path[i - 1][0]);
            dy = Math.abs(path[i][1] - path[i - 1][1]);
            Math.max(dx, dy).should.equal(1);
        }
    }
    PF.Util.pathLength(path).should.be.approximately(
        PF.Util.pathLength(expected), 1e-6
    );
    planner.distance().should.be.approximately(
        PF.Util.pathLength(expected), 1e-6
    );
}

function repairTest(name, opt, heuristics) {
    describe('DStarLite repair, ' + name, function() {
        heuristics.forEach(function(h) {
            it('should match A* after every change (' + h.name + ')', function() {
                var rand = random(12345 + h.name.length),
                    astar = new PF.AStarFinder(opt),
                    finderOpt = { diagonalMovement: opt.diagonalMovement },
                    round, step, width, height, matrix, planner,
                    sx, sy, ex, ey, x, y, n, i, path;

                if (h.fn) {
                    finderOpt.heuristic = h.fn;
                }

                for (round = 0; round < 60; ++round) {
                    width = 3 + rand(14);
                    height = 3 + rand(14);
                    matrix = randomMatrix(rand, width, height, rand(45));
                    sx = rand(width); sy = rand(height);
                    ex = rand(width); ey = rand(height);
                    matrix[sy][sx] = 0;
                    matrix[ey][ex] = 0;

                    planner = new PF.DStarLiteFinder(finderOpt).createPlanner(
                        sx, sy, ex, ey, new PF.Grid(matrix)
                    );
                    planner.computeShortestPath();
                    checkAgainstAStar(planner, astar, matrix, sx, sy, ex, ey);

                    for (step = 0; step < 40; ++step) {
                        // block or clear a few cells
                        n = rand(4);
                        for (i = 0; i < n; ++i) {
                            x = rand(width); y = rand(height);
                            if ((x === sx && y === sy) || (x === ex && y === ey)) {
                                continue;
                            }
                            matrix[y][x] = matrix[y][x] ? 0 : 1;
                            planner.setWalkableAt(x, y, !matrix[y][x]);
                        }

                        // move the start: mostly along the path, sometimes
                        // to a free cell anywhere
                        if (rand(10) === 0) {
                            x = rand(width); y = rand(height);
                            if (!matrix[y][x]) {
                                sx = x; sy = y;
                                planner.moveStart(sx, sy);
                            }
                        } else if (rand(3) > 0) {
                            planner.computeShortestPath();
                            path = planner.getPath();
                            if (path.length > 1) {
                                sx = path[1][0]; sy = path[1][1];
                                planner.moveStart(sx, sy);
                            }
                        }

                        planner.computeShortestPath();
                        checkAgainstAStar(planner, astar, matrix, sx, sy, ex, ey);
                    }
                }
            });
        });
    });
}

var zero = function() { return 0; };

repairTest('no diagonals', {
    diagonalMovement: PF.DiagonalMovement.Never
}, [
    { name: 'manhattan' },
    { name: 'euclidean', fn: PF.Heuristic.euclidean },
    { name: 'none', fn: zero }
]);

repairTest('diagonals if at most one obstacle', {
    diagonalMovement: PF.DiagonalMovement.IfAtMostOneObstacle
}, [
    { name: 'octile' },
    { name: 'euclidean', fn: PF.Heuristic.euclidean },
    { name: 'chebyshev', fn: PF.Heuristic.chebyshev },
    { name: 'none', fn: zero }
]);

repairTest('diagonals only when no obstacles', {
    diagonalMovement: PF.DiagonalMovement.OnlyWhenNoObstacles
}, [
    { name: 'octile' },
    { name: 'none', fn: zero }
]);

repairTest('diagonals always', {
    diagonalMovement: PF.DiagonalMovement.Always
}, [
    { name: 'octile' },
    { name: 'none', fn: zero }
]);

describe('DStarLite repair, work', function() {
    it('should only work where a change matters', function() {
        var grid = new PF.Grid(30, 30),
            planner = new PF.DStarLiteFinder().createPlanner(2, 15, 27, 15, grid),
            first = planner.computeShortestPath(),
            second, third;

        first.should.be.above(20);

        // a wall far away from the path, behind the start
        planner.setWalkableAt(0, 0, false);
        second = planner.computeShortestPath();
        second.should.be.below(5);

        // a wall on the path, half way: two cells more
        planner.setWalkableAt(15, 15, false);
        third = planner.computeShortestPath();
        third.should.be.above(0);
        planner.getPath().length.should.equal(28);
        planner.totalSteps.should.equal(first + second + third);
    });

    it('should need no work when the start moves along the path', function() {
        var grid = new PF.Grid(20, 20),
            planner = new PF.DStarLiteFinder().createPlanner(1, 1, 18, 18, grid),
            path, i;

        planner.computeShortestPath();
        path = planner.getPath();
        for (i = 1; i < path.length; ++i) {
            planner.moveStart(path[i][0], path[i][1]);
            planner.computeShortestPath().should.equal(0);
            planner.getPath().length.should.equal(path.length - i);
        }
    });
});
