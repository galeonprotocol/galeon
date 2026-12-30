// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-021
pragma solidity 0.8.39;

/// @notice A small USDC for tests, with six decimals. Anyone can mint. `setMode` makes later transfers
/// misbehave in one way.
contract TestUsdc {
    enum Mode {
        Normal,
        ReturnFalse, // moves nothing and returns false
        ReturnFalseAndMove, // moves the amount and returns false
        MoveLess, // one unit less leaves and arrives
        MoveMore, // one unit more leaves and arrives
        ArriveLess, // the right amount leaves, one unit less arrives
        MoveNothing, // moves nothing and returns true
        CallBack // calls `target` first, then moves the amount
    }

    string public constant symbol = "USDC";
    uint8 public constant decimals = 6;

    mapping(address account => uint256 amount) public balanceOf;
    mapping(address owner => mapping(address spender => uint256 amount)) public allowance;

    Mode public mode;
    uint256 public skip;
    address public target;
    bytes public data;
    bool public callSucceeded;
    bytes public callAnswer;

    event Transfer(address indexed from, address indexed to, uint256 amount);

    /// @param after_ How many transfers still work before the mode starts.
    function setMode(Mode mode_, uint256 after_) external {
        mode = mode_;
        skip = after_;
    }

    function setCall(address target_, bytes calldata data_) external {
        target = target_;
        data = data_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        return _transfer(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        return _transfer(from, to, amount);
    }

    function _transfer(address from, address to, uint256 amount) internal virtual returns (bool) {
        Mode current = mode;
        if (skip != 0) {
            skip--;
            current = Mode.Normal;
        }
        if (current == Mode.ReturnFalse) return false;
        if (current == Mode.MoveNothing) return true;
        if (current == Mode.CallBack) (callSucceeded, callAnswer) = target.call(data);

        uint256 leaves = amount;
        uint256 arrives = amount;
        if (current == Mode.MoveLess) (leaves, arrives) = (amount - 1, amount - 1);
        if (current == Mode.MoveMore) (leaves, arrives) = (amount + 1, amount + 1);
        if (current == Mode.ArriveLess) arrives = amount - 1;
        require(balanceOf[from] >= leaves, "balance");
        balanceOf[from] -= leaves;
        balanceOf[to] += arrives;
        emit Transfer(from, to, arrives);
        return current != Mode.ReturnFalseAndMove;
    }
}
